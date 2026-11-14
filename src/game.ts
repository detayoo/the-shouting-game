import * as THREE from 'three'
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
const TOLERANCE = 0.06
const START_SPEED = 15
const MAX_SPEED = 32
const START_LIVES = 3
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
  private carPaint: THREE.MeshStandardMaterial
  private shadow: THREE.Mesh
  private roadTex: THREE.Texture
  private brickMat: THREE.MeshStandardMaterial
  private ground: THREE.Mesh
  private obstacles: Obstacle[] = []
  private debris: Debris[] = []
  private clock = new THREE.Clock()

  private running = false
  private speed = START_SPEED
  private distanceToNext = 40
  private shake = 0
  private flash = 0
  private stats: GameStats = this.freshStats()

  /** Polled every frame for the shape the player wants */
  getShape: () => Shape = () => 'normal'

  private canvas: HTMLCanvasElement
  private events: GameEvents

  constructor(canvas: HTMLCanvasElement, events: GameEvents) {
    this.canvas = canvas
    this.events = events
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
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
    const side = new THREE.MeshStandardMaterial({ color: 0x4b4b50 })
    const top = new THREE.MeshStandardMaterial({ map: this.roadTex, roughness: 0.9 })
    const road = new THREE.Mesh(new THREE.BoxGeometry(ROAD_W, 0.4, ROAD_LEN), [side, side, top, side, side, side])
    road.position.set(0, -0.2, -ROAD_LEN / 2 + 12)
    this.scene.add(road)

    // Ground, only shown when there's no selfie camera behind the scene
    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.MeshStandardMaterial({ color: 0x9cc77a, roughness: 1 }),
    )
    this.ground.rotation.x = -Math.PI / 2
    this.ground.position.y = -0.4
    this.scene.add(this.ground)

    this.brickMat = new THREE.MeshStandardMaterial({ map: brickTexture(), roughness: 0.95 })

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

    this.setSelfieBackground(false)
    this.resize()
    window.addEventListener('resize', () => this.resize())
    this.renderer.setAnimationLoop(() => this.frame())
  }

  /** With the selfie camera on, the 3D scene is transparent so the video shows through. */
  setSelfieBackground(on: boolean) {
    this.ground.visible = !on
    this.scene.background = on ? null : new THREE.Color(0xbfe3ff)
    this.scene.fog = on ? null : new THREE.Fog(0xbfe3ff, 55, 100)
  }

  start() {
    for (const o of this.obstacles) this.scene.remove(o.group)
    for (const d of this.debris) this.scene.remove(d.mesh)
    this.obstacles = []
    this.debris = []
    this.speed = START_SPEED
    this.distanceToNext = 0
    this.stats = this.freshStats()
    this.car.rotation.set(0, 0, 0)
    this.events.onScore(0)
    this.events.onLives(START_LIVES)
    this.running = true
    this.clock.getDelta()
  }

  stop() {
    this.running = false
    this.posed = null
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
  }

  private freshStats(): GameStats {
    return { score: 0, lives: START_LIVES, seconds: 0, crashes: { bridge: 0, gap: 0 } }
  }

  private resize() {
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    // Portrait phones: pull the camera back so the whole road width fits
    this.camera.fov = w / h < 0.8 ? 72 : 60
    this.camera.updateProjectionMatrix()
  }

  private frame() {
    const dt = Math.min(this.clock.getDelta(), 0.05)
    const playing = this.running

    if (playing) {
      this.stats.seconds += dt
      this.speed = Math.min(MAX_SPEED, this.speed + dt * 0.35)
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
        // Gaps shrink a little as speed rises, but always leave time to switch voice
        this.distanceToNext = Math.max(this.speed * 1.5, 34 - this.stats.score * 0.6) + Math.random() * 10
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
          o.kind === 'bridge' ? carH <= BRIDGE_CLEARANCE + TOLERANCE : carW <= GAP_WIDTH + TOLERANCE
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

    this.renderer.render(this.scene, this.camera)
  }

  private spawn(kind: ObstacleKind) {
    const group = new THREE.Group()
    let depth: number
    if (kind === 'bridge') {
      depth = 1.6
      const pillarW = 1.4
      const height = 2.3
      const px = ROAD_W / 2 + pillarW / 2
      for (const x of [-px, px]) {
        const pillar = new THREE.Mesh(bricksBox(pillarW, height, depth), this.brickMat)
        pillar.position.set(x, height / 2, 0)
        group.add(pillar)
      }
      const beamH = height - BRIDGE_CLEARANCE
      const beam = new THREE.Mesh(bricksBox(ROAD_W + pillarW * 2, beamH, depth), this.brickMat)
      beam.position.set(0, BRIDGE_CLEARANCE + beamH / 2, 0)
      group.add(beam)
    } else {
      depth = 6
      const height = 1.9
      const wallW = ROAD_W / 2 - GAP_WIDTH / 2 + 1.6 // overhangs the road edge
      for (const sign of [-1, 1]) {
        const wall = new THREE.Mesh(bricksBox(wallW, height, depth), this.brickMat)
        wall.position.set(sign * (GAP_WIDTH / 2 + wallW / 2), height / 2, 0)
        group.add(wall)
      }
    }
    group.position.z = SPAWN_Z
    group.scale.y = 0
    this.scene.add(group)
    this.obstacles.push({ kind, group, depth, age: 0, resolved: false })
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
    const geo = new THREE.BoxGeometry(0.5, 0.25, 0.3)
    for (let i = 0; i < 26; i++) {
      const mesh = new THREE.Mesh(geo, this.brickMat)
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
