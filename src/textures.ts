import * as THREE from 'three'

function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!] as const
}

function finish(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

/** One texture tile = 1 world unit wide, 1 world unit tall */
export function brickTexture() {
  const [c, g] = canvas(256, 256)
  g.fillStyle = '#d9c7b4' // mortar
  g.fillRect(0, 0, 256, 256)
  const rows = 8
  const bh = 256 / rows
  const bw = 256 / 4
  for (let r = 0; r < rows; r++) {
    const offset = r % 2 ? bw / 2 : 0
    for (let i = -1; i < 5; i++) {
      const x = i * bw + offset
      const hue = 6 + Math.random() * 10
      const light = 40 + Math.random() * 14
      g.fillStyle = `hsl(${hue} 52% ${light}%)`
      g.fillRect(x + 3, r * bh + 3, bw - 6, bh - 6)
      // speckle
      for (let s = 0; s < 18; s++) {
        g.fillStyle = `hsla(${hue} 40% ${light + (Math.random() * 20 - 10)}% / 0.6)`
        g.fillRect(x + 3 + Math.random() * (bw - 8), r * bh + 3 + Math.random() * (bh - 8), 2, 2)
      }
    }
  }
  return finish(c)
}

/** Asphalt with a dashed centre line. One tile = road width × 8 units */
export function roadTexture() {
  const [c, g] = canvas(128, 256)
  g.fillStyle = '#6d6d70'
  g.fillRect(0, 0, 128, 256)
  for (let i = 0; i < 2500; i++) {
    const v = 90 + Math.random() * 40
    g.fillStyle = `rgb(${v},${v},${v + 2})`
    g.fillRect(Math.random() * 128, Math.random() * 256, 1.5, 1.5)
  }
  g.fillStyle = '#f2f2ee'
  g.fillRect(61, 20, 6, 110)
  g.fillStyle = 'rgba(255,255,255,0.55)'
  g.fillRect(4, 0, 3, 256)
  g.fillRect(121, 0, 3, 256)
  return finish(c)
}

/** Soft dark ellipse for a fake shadow */
export function shadowTexture() {
  const [c, g] = canvas(128, 128)
  const grad = g.createRadialGradient(64, 64, 10, 64, 64, 64)
  grad.addColorStop(0, 'rgba(0,0,0,0.55)')
  grad.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 128, 128)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/**
 * A box whose UVs are scaled to its real size, so a shared brick texture
 * keeps the same brick size on every face of every wall.
 */
export function bricksBox(w: number, h: number, d: number, unitsPerTile = 1.6) {
  const geo = new THREE.BoxGeometry(w, h, d)
  const uv = geo.attributes.uv as THREE.BufferAttribute
  // Face order: +x, -x, +y, -y, +z, -z; 4 vertices each
  const dims: [number, number][] = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ]
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v
      uv.setXY(i, (uv.getX(i) * dims[f][0]) / unitsPerTile, (uv.getY(i) * dims[f][1]) / unitsPerTile)
    }
  }
  uv.needsUpdate = true
  return geo
}
