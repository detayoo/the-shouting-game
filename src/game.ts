import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { buildCar, CAR_H, CAR_L, CAR_W } from './car'
import { bricksBox, brickTexture, roadTexture, shadowTexture } from './textures'

export type Shape = 'normal' | 'flat' | 'thin'
export type ObstacleKind = 'bridge' | 'gap'

/** Car scale for each shape. Normal fits through neither obstacle. */
const SHAPES: Record<Shape, { x: number; y: number }> = {
  normal: { x: 1, y: 1 },
  flat: { x: 1.35, y: 0.42 }, // bass: low and wide, slides under bridges
  thin: { x: 0.5, y: 1.5 }, // treble: tall and narrow, squeezes through gaps
}

const ROAD_W = 4
const ROAD_LEN = 260
const BRIDGE_CLEARANCE = 0.7
const GAP_WIDTH = 1.1
const SPAWN_Z = -95
/** The first wall appears closer so the action starts quickly */
const FIRST_SPAWN_Z = -48

export type Difficulty = 'easy' | 'normal' | 'hard'

interface Settings {
  startSpeed: number
  maxSpeed: number
  /** Speed gained per second */
  accel: number
  /** Minimum seconds between walls, so there's always time to switch voice */
  minGapSeconds: number
  /** Starting distance between walls; shrinks as the score rises */
  baseGap: number
  /** How forgiving the fit check is, in world units */
  tolerance: number
  lives: number
}

export const DIFFICULTY: Record<Difficulty, Settings> = {
  easy: { startSpeed: 11, maxSpeed: 22, accel: 0.2, minGapSeconds: 1.9, baseGap: 44, tolerance: 0.14, lives: 5 },
  normal: { startSpeed: 15, maxSpeed: 32, accel: 0.35, minGapSeconds: 1.5, baseGap: 34, tolerance: 0.06, lives: 3 },
  hard: { startSpeed: 19, maxSpeed: 40, accel: 0.5, minGapSeconds: 1.15, baseGap: 28, tolerance: 0.0, lives: 3 },
}
const DEPTH: Record<ObstacleKind, number> = { bridge: 1.6, gap: 6 }
const CAM_Y = 5.2
const CAM_Z = 8

interface Obstacle {
  kind: ObstacleKind
  group: THREE.Group
  depth: number
  age: number
  resolved: boolean
}

interface Debris {
  mesh: THREE.Mesh
  vel: THREE.Vector3
  spin: THREE.Vector3
  life: number
}

export interface GameStats {
  score: number
  lives: number
  seconds: number
  crashes: Record<ObstacleKind, number>
}

export interface GameEvents {
  onScore(score: number): void
  onLives(lives: number): void
  onGameOver(stats: GameStats): void
}

export class Game {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(60, 1, 0.1, 300)
  private car: THREE.Group
  private carPaint: THREE.MeshPhongMaterial
  private shadow: THREE.Mesh
  private roadTex: THREE.Texture
  private brickMat: THREE.MeshLambertMaterial
  private geo: Record<ObstacleKind | 'debris', THREE.BufferGeometry>
  private ground: THREE.Mesh
  private obstacles: Obstacle[] = []
  private debris: Debris[] = []
  private clock = new THREE.Clock()

  private running = false
  private settings: Settings = DIFFICULTY.normal
  private paused = false
  private speed = DIFFICULTY.normal.startSpeed
  private distanceToNext = 40
  private shake = 0
  private flash = 0
  private stats: GameStats = this.freshStats()
  private needsRender = true
  private pixelRatio = 1
  private slowTime = 0
  private slowFrames = 0

  /** Polled every frame for the shape the player wants */
  getShape: () => Shape = () => 'normal'

  private canvas: HTMLCanvasElement
  private events: GameEvents

  constructor(canvas: HTMLCanvasElement, events: GameEvents) {
    this.canvas = canvas
    this.events = events
    const dpr = window.devicePixelRatio || 1
    // High-density screens don't need antialiasing, and it is costly on cheap GPUs
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: dpr < 1.5, alpha: true, powerPreference: 'default' })
    this.pixelRatio = Math.min(dpr, 1.5)
    this.renderer.setPixelRatio(this.pixelRatio)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace

    this.camera.position.set(0, CAM_Y, CAM_Z)
    this.camera.lookAt(0, 0, -14)

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a6a, 1.6))
    const sun = new THREE.DirectionalLight(0xffffff, 1.8)
    sun.position.set(4, 10, 6)
    this.scene.add(sun)

    // Road: a raised slab, like a toy track floating over the room
    this.roadTex = roadTexture()
    this.roadTex.repeat.set(1, ROAD_LEN / 8)
    const side = new THREE.MeshLambertMaterial({ color: 0x4b4b50 })
    const top = new THREE.MeshLambertMaterial({ map: this.roadTex })
    const road = new THREE.Mesh(new THREE.BoxGeometry(ROAD_W, 0.4, ROAD_LEN), [side, side, top, side, side, side])
    road.position.set(0, -0.2, -ROAD_LEN / 2 + 12)
    this.scene.add(road)

    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshLambertMaterial({ color: 0x9cc77a }))
    this.ground.rotation.x = -Math.PI / 2
    this.ground.position.y = -0.4
    this.scene.add(this.ground)

    this.brickMat = new THREE.MeshLambertMaterial({ map: brickTexture() })
    this.geo = buildObstacleGeometry()

    const built = buildCar()
    this.car = built.car
    this.carPaint = built.paint
    this.scene.add(this.car)

    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false }),
    )
    this.shadow.rotation.x = -Math.PI / 2
    this.shadow.position.y = 0.01
    this.scene.add(this.shadow)

    this.setTransparent(false)
    this.warmUp()
    this.resize()
    window.addEventListener('resize', () => this.resize())
    this.renderer.setAnimationLoop(() => this.frame())
  }

  /** Transparent background, used to render share images. */
  setTransparent(on: boolean) {
    this.needsRender = true
    this.ground.visible = !on
    this.scene.background = on ? null : new THREE.Color(0xbfe3ff)
    this.scene.fog = on ? null : new THREE.Fog(0xbfe3ff, 55, 100)
  }

  start(difficulty: Difficulty) {
    this.settings = DIFFICULTY[difficulty]
    for (const o of this.obstacles) this.scene.remove(o.group)
    for (const d of this.debris) this.scene.remove(d.mesh)
    this.obstacles = []
    this.debris = []
    this.speed = this.settings.startSpeed
    this.stats = this.freshStats()
    this.car.rotation.set(0, 0, 0)
    this.events.onScore(0)
    this.events.onLives(this.stats.lives)
    this.running = true
    this.paused = false
    this.posed = null
    this.spawn(Math.random() < 0.5 ? 'bridge' : 'gap', FIRST_SPAWN_Z)
    this.distanceToNext = this.nextGap()
    this.clock.getDelta()
  }

  stop() {
    this.running = false
    this.paused = false
    this.posed = null
  }

  get isPaused() {
    return this.paused
  }

  pause() {
    if (!this.running) return
    this.paused = true
  }

  resume() {
    if (!this.paused) return
    this.paused = false
    this.clock.getDelta() // don't count the paused time as one huge frame
  }

  private nextGap() {
    const { minGapSeconds, baseGap } = this.settings
    return Math.max(this.speed * minGapSeconds, baseGap - this.stats.score * 0.6) + Math.random() * 10
  }

  private posed: Shape | null = null

  /** Freeze a still scene (used to render share images in dev). */
  pose(shape: Shape, walls: { kind: ObstacleKind; z: number }[]) {
    this.running = false
    this.speed = 0
    for (const o of this.obstacles) this.scene.remove(o.group)
    this.obstacles = []
    for (const w of walls) {
      this.spawn(w.kind)
      const o = this.obstacles[this.obstacles.length - 1]
      o.group.position.z = w.z
      o.age = 1
      o.resolved = true
    }
    this.posed = shape
    this.needsRender = true
  }

  private freshStats(): GameStats {
    return { score: 0, lives: this.settings.lives, seconds: 0, crashes: { bridge: 0, gap: 0 } }
  }

  private resize() {
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    // Portrait phones: pull the camera back so the whole road width fits
    this.camera.fov = w / h < 0.8 ? 72 : 60
    this.camera.updateProjectionMatrix()
    this.needsRender = true
  }

  /**
   * Compile every shader and upload every texture up front. Otherwise the first
   * wall causes a visible stall on slower phones while the GPU prepares it.
   */
  private warmUp() {
    const meshes = [
      new THREE.Mesh(this.geo.bridge, this.brickMat),
      new THREE.Mesh(this.geo.gap, this.brickMat),
      new THREE.Mesh(this.geo.debris, this.brickMat),
    ]
    meshes.forEach((m, i) => {
      m.position.set(i * 8 - 8, 0, -30)
      this.scene.add(m)
    })
    this.renderer.compile(this.scene, this.camera)
    this.renderer.render(this.scene, this.camera)
    meshes.forEach((m) => this.scene.remove(m))
    this.needsRender = true
  }

  /** Drop the render resolution if the device can't keep up. */
  private adaptQuality(rawDt: number) {
    this.slowTime += rawDt
    this.slowFrames++
    if (this.slowFrames < 90) return
    const avg = this.slowTime / this.slowFrames
    this.slowTime = 0
    this.slowFrames = 0
    if (avg > 1 / 40 && this.pixelRatio > 0.75) {
      this.pixelRatio = Math.max(0.75, this.pixelRatio - 0.25)
      this.renderer.setPixelRatio(this.pixelRatio)
      this.resize()
    }
  }

  private frame() {
    if (this.paused) return
    const rawDt = this.clock.getDelta()
    const dt = Math.min(rawDt, 0.05)
    const playing = this.running
    if (playing) this.adaptQuality(rawDt)

    if (playing) {
      this.stats.seconds += dt
      this.speed = Math.min(this.settings.maxSpeed, this.speed + dt * this.settings.accel)
    } else {
      this.speed = Math.max(0, this.speed - dt * 25)
    }
    const move = this.speed * dt
    this.roadTex.offset.y += move / 8

    // Car shape: smooth toward the target scale
    const target = SHAPES[this.posed ?? (playing ? this.getShape() : 'normal')]
    const k = 1 - Math.exp(-dt * 16)
    this.car.scale.x += (target.x - this.car.scale.x) * k
    this.car.scale.y += (target.y - this.car.scale.y) * k
    this.car.scale.z = 1 + (1 - this.car.scale.y) * 0.15
    this.car.position.y = playing ? Math.abs(Math.sin(performance.now() / 70)) * 0.02 : 0
    this.car.rotation.y *= 1 - k
    this.shadow.scale.set(CAR_W * this.car.scale.x * 1.4, CAR_L * 1.2, 1)

    // Spawning
    if (playing) {
      this.distanceToNext -= move
      if (this.distanceToNext <= 0) {
        this.spawn(Math.random() < 0.5 ? 'bridge' : 'gap')
        this.distanceToNext = this.nextGap()
      }
    }

    // Obstacles
    const carW = CAR_W * this.car.scale.x
    const carH = CAR_H * this.car.scale.y
    for (const o of this.obstacles) {
      o.group.position.z += move
      o.age += dt
      const rise = Math.min(1, o.age / 0.35)
      o.group.scale.y = 1 - Math.pow(1 - rise, 3)

      const front = o.group.position.z - o.depth / 2
      const back = o.group.position.z + o.depth / 2
      const overlapping = back > -CAR_L / 2 && front < CAR_L / 2
      if (!o.resolved && playing && overlapping) {
        const fits =
          o.kind === 'bridge'
            ? carH <= BRIDGE_CLEARANCE + this.settings.tolerance
            : carW <= GAP_WIDTH + this.settings.tolerance
        if (!fits) this.crash(o)
      }
      if (!o.resolved && front > CAR_L / 2) {
        o.resolved = true
        if (playing) {
          this.stats.score++
          this.events.onScore(this.stats.score)
        }
      }
    }
    this.obstacles = this.obstacles.filter((o) => {
      const gone = o.group.position.z - o.depth / 2 > 14
      if (gone) this.scene.remove(o.group)
      return !gone
    })

    // Debris
    for (const d of this.debris) {
      d.vel.y -= 18 * dt
      d.mesh.position.addScaledVector(d.vel, dt)
      d.mesh.position.z += move
      d.mesh.rotation.x += d.spin.x * dt
      d.mesh.rotation.y += d.spin.y * dt
      d.life -= dt
    }
    this.debris = this.debris.filter((d) => {
      if (d.life <= 0) this.scene.remove(d.mesh)
      return d.life > 0
    })

    // Crash feedback
    this.flash = Math.max(0, this.flash - dt * 2.5)
    this.carPaint.emissive.setRGB(this.flash, 0, 0)
    this.shake = Math.max(0, this.shake - dt)
    const s = this.shake * 0.6
    this.camera.position.set((Math.random() - 0.5) * s, CAM_Y + (Math.random() - 0.5) * s, CAM_Z)

    // Nothing moving (menus): skip drawing to save battery and keep the UI smooth
    const settled =
      !playing &&
      this.speed === 0 &&
      this.debris.length === 0 &&
      this.flash === 0 &&
      this.shake === 0 &&
      Math.abs(this.car.scale.x - target.x) < 0.001 &&
      Math.abs(this.car.scale.y - target.y) < 0.001
    if (settled && !this.needsRender) return
    this.needsRender = false
    this.renderer.render(this.scene, this.camera)
  }

  private spawn(kind: ObstacleKind, z = SPAWN_Z) {
    const group = new THREE.Group()
    group.add(new THREE.Mesh(this.geo[kind], this.brickMat))
    group.position.z = z
    group.scale.y = 0
    this.scene.add(group)
    this.obstacles.push({ kind, group, depth: DEPTH[kind], age: 0, resolved: false })
  }

  private crash(o: Obstacle) {
    o.resolved = true
    o.group.visible = false
    this.stats.crashes[o.kind]++
    this.stats.lives--
    this.events.onLives(this.stats.lives)
    this.shake = 0.45
    this.flash = 1
    this.car.rotation.y = (Math.random() < 0.5 ? -1 : 1) * 0.5

    // Burst the wall into bricks
    for (let i = 0; i < 14; i++) {
      const mesh = new THREE.Mesh(this.geo.debris, this.brickMat)
      mesh.position.set((Math.random() - 0.5) * ROAD_W, 0.3 + Math.random() * 1.6, o.group.position.z)
      this.scene.add(mesh)
      this.debris.push({
        mesh,
        vel: new THREE.Vector3((Math.random() - 0.5) * 9, 4 + Math.random() * 6, -2 - Math.random() * 6),
        spin: new THREE.Vector3(Math.random() * 10, Math.random() * 10, 0),
        life: 1.4,
      })
    }

    if (this.stats.lives <= 0) {
      this.running = false
      this.events.onGameOver({ ...this.stats, crashes: { ...this.stats.crashes } })
    }
  }
}

/** Each obstacle is one merged mesh, built once and shared by every wall. */
function buildObstacleGeometry(): Record<ObstacleKind | 'debris', THREE.BufferGeometry> {
  const place = (g: THREE.BufferGeometry, x: number, y: number) => g.translate(x, y, 0)

  const pillarW = 1.4
  const bridgeH = 2.3
  const px = ROAD_W / 2 + pillarW / 2
  const beamH = bridgeH - BRIDGE_CLEARANCE
  const bridge = mergeGeometries([
    place(bricksBox(pillarW, bridgeH, DEPTH.bridge), -px, bridgeH / 2),
    place(bricksBox(pillarW, bridgeH, DEPTH.bridge), px, bridgeH / 2),
    place(bricksBox(ROAD_W, beamH, DEPTH.bridge), 0, BRIDGE_CLEARANCE + beamH / 2),
  ])!

  const gapH = 1.9
  const wallW = ROAD_W / 2 - GAP_WIDTH / 2 + 1.6 // overhangs the road edge
  const wx = GAP_WIDTH / 2 + wallW / 2
  const gap = mergeGeometries([
    place(bricksBox(wallW, gapH, DEPTH.gap), -wx, gapH / 2),
    place(bricksBox(wallW, gapH, DEPTH.gap), wx, gapH / 2),
  ])!

  return { bridge, gap, debris: new THREE.BoxGeometry(0.5, 0.25, 0.3) }
}
