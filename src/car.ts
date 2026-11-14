import * as THREE from 'three'

export const CAR_W = 1.6
export const CAR_H = 1.0
export const CAR_L = 3.0

/** A chunky low-poly sports car. Origin sits at the bottom centre so scaling Y keeps it on the road. */
export function buildCar(color = 0xf5c518) {
  const car = new THREE.Group()
  const paint = new THREE.MeshStandardMaterial({ color, metalness: 0.35, roughness: 0.35 })
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b1b1f, roughness: 0.6 })
  const glass = new THREE.MeshStandardMaterial({ color: 0x23262e, metalness: 0.6, roughness: 0.15 })
  const tail = new THREE.MeshStandardMaterial({ color: 0xff2a2a, emissive: 0xff1010, emissiveIntensity: 1.2 })

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geo, mat)
    m.position.set(x, y, z)
    car.add(m)
    return m
  }

  // Body
  add(new THREE.BoxGeometry(CAR_W, 0.42, CAR_L), paint, 0, 0.38, 0)
  // Nose slope
  const nose = add(new THREE.BoxGeometry(CAR_W * 0.96, 0.18, 0.9), paint, 0, 0.62, -1.0)
  nose.rotation.x = 0.18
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
  const wheelGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.22, 16)
  wheelGeo.rotateZ(Math.PI / 2)
  for (const x of [-CAR_W / 2 + 0.05, CAR_W / 2 - 0.05]) {
    for (const z of [-0.95, 1.0]) add(wheelGeo, dark, x, 0.24, z)
  }

  return { car, paint }
}
