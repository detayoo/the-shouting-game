import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export const CAR_W = 1.6
export const CAR_H = 1.0
export const CAR_L = 3.0

/**
 * A chunky low-poly sports car. Parts are merged per material so the whole car
 * is 4 draw calls, which matters on low-end phones.
 * Origin sits at the bottom centre so scaling Y keeps it on the road.
 */
export function buildCar(color = 0xf5c518) {
  const paint = new THREE.MeshPhongMaterial({ color, shininess: 60, specular: 0x555555 })
  const dark = new THREE.MeshLambertMaterial({ color: 0x1b1b1f })
  const glass = new THREE.MeshPhongMaterial({ color: 0x23262e, shininess: 90 })
  const tail = new THREE.MeshBasicMaterial({ color: 0xff3030 })

  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>()
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rotX = 0) => {
    if (rotX) geo.rotateX(rotX)
    geo.translate(x, y, z)
    const list = parts.get(mat) ?? []
    list.push(geo.index ? geo.toNonIndexed() : geo)
    parts.set(mat, list)
  }

  // Body
  add(new THREE.BoxGeometry(CAR_W, 0.42, CAR_L), paint, 0, 0.38, 0)
  add(new THREE.BoxGeometry(CAR_W * 0.96, 0.18, 0.9), paint, 0, 0.62, -1.0, 0.18)
  // Cabin
  add(new THREE.BoxGeometry(CAR_W * 0.74, 0.34, 1.35), glass, 0, 0.76, 0.15)
  add(new THREE.BoxGeometry(CAR_W * 0.7, 0.05, 1.1), paint, 0, 0.95, 0.2)
  // Rear deck, spoiler
  add(new THREE.BoxGeometry(CAR_W * 0.92, 0.08, 0.6), dark, 0, 0.64, 1.15)
  add(new THREE.BoxGeometry(CAR_W * 1.02, 0.05, 0.28), dark, 0, 0.88, 1.35)
  add(new THREE.BoxGeometry(0.06, 0.24, 0.12), dark, -0.55, 0.74, 1.35)
  add(new THREE.BoxGeometry(0.06, 0.24, 0.12), dark, 0.55, 0.74, 1.35)
  // Tail lights + rear grille
  add(new THREE.BoxGeometry(0.42, 0.08, 0.04), tail, -0.5, 0.48, CAR_L / 2 + 0.01)
  add(new THREE.BoxGeometry(0.42, 0.08, 0.04), tail, 0.5, 0.48, CAR_L / 2 + 0.01)
  add(new THREE.BoxGeometry(0.6, 0.14, 0.04), dark, 0, 0.3, CAR_L / 2 + 0.01)
  // Wheels
  for (const x of [-CAR_W / 2 + 0.05, CAR_W / 2 - 0.05]) {
    for (const z of [-0.95, 1.0]) {
      const wheel = new THREE.CylinderGeometry(0.24, 0.24, 0.22, 10)
      wheel.rotateZ(Math.PI / 2)
      add(wheel, dark, x, 0.24, z)
    }
  }

  const car = new THREE.Group()
  for (const [mat, geos] of parts) {
    const merged = mergeGeometries(geos)
    if (merged) car.add(new THREE.Mesh(merged, mat))
    geos.forEach((g) => g.dispose())
  }
  return { car, paint }
}
