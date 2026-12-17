import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const cars = [
  { id: 'formula', name: 'Formula 01', type: 'Open wheel', color: '#f9513e', speed: 68, acceleration: 19, steering: 1.72 },
  { id: 'gt', name: 'GT Sprint', type: 'Touring', color: '#8fc4ff', speed: 59, acceleration: 15, steering: 1.50 },
] as const;
export type Car = typeof cars[number];

function box(parent: THREE.Object3D, material: THREE.Material, size: number[], x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

export function makeCar(car: Car, color: string = car.color) {
  const group = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color, metalness: 0.2, roughness: 0.31 });
  const carbon = new THREE.MeshStandardMaterial({ color: '#131721', roughness: 0.63 });
  const glass = new THREE.MeshStandardMaterial({ color: '#273a54', metalness: 0.25, roughness: 0.16 });
  const lamps = new THREE.MeshBasicMaterial({ color: '#fff4ca' });
  const formula = car.id === 'formula';
  box(group, paint, [formula ? 1.24 : 1.98, .44, formula ? 4.56 : 3.87], 0, .58, 0);
  box(group, formula ? paint : glass, [formula ? .66 : 1.65, .32, formula ? 2.14 : 1.75], 0, .92, formula ? .45 : -.18);
  box(group, carbon, [formula ? .55 : 1.45, .21, .72], 0, 1.11, -.32);
  box(group, paint, [2.07, .13, .45], 0, .34, formula ? 2.30 : 1.98);
  box(group, carbon, [1.75, .10, .42], 0, 1.09, formula ? -2.18 : -1.78);
  for (const x of [-1, 1]) {
    box(group, lamps, [.27, .10, .035], x * .62, .64, 1.95);
    for (const z of formula ? [-1.7, 1.7] : [-1.23, 1.26]) {
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(.44, .44, .42, 14), carbon);
      tire.rotation.z = Math.PI / 2;
      tire.position.set(x * (formula ? .98 : .89), .44, z);
      group.add(tire);
    }
  }
  if (formula) group.scale.x = .798;
  return group;
}

export async function loadCar(file: File) {
  const data = await file.arrayBuffer();
  const header = new DataView(data);
  if (data.byteLength < 20 || header.getUint32(0, true) !== 0x46546c67) throw new Error('Choose a binary glTF (.glb) model.');
  const jsonLength = header.getUint32(12, true);
  if (jsonLength > data.byteLength - 20) throw new Error('The GLB file is incomplete.');
  const model = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, jsonLength))) as {
    buffers?: { uri?: string }[]; images?: { uri?: string }[];
  };
  if ([...model.buffers ?? [], ...model.images ?? []].some(item => item.uri && !item.uri.startsWith('data:'))) {
    throw new Error('Export a self-contained GLB with embedded textures.');
  }
  const gltf = await new GLTFLoader().parseAsync(data, '');
  const bounds = new THREE.Box3().setFromObject(gltf.scene);
  const size = bounds.getSize(new THREE.Vector3());
  if (bounds.isEmpty() || !Number.isFinite(size.length()) || size.length() === 0) throw new Error('The model has no visible geometry.');
  const scale = 4.25 / Math.max(size.x, size.z, size.y);
  gltf.scene.scale.multiplyScalar(scale);
  const center = bounds.getCenter(new THREE.Vector3());
  const car = new THREE.Group();
  car.add(gltf.scene);
  gltf.scene.position.add(new THREE.Vector3(-center.x * scale, -bounds.min.y * scale, -center.z * scale));
  return car;
}

export function disposeObject(object: THREE.Object3D) {
  const geometry = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  object.traverse(child => {
    if (!(child instanceof THREE.Mesh)) return;
    geometry.add(child.geometry);
    for (const material of [child.material].flat()) materials.add(material);
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
    material.dispose();
  }
  geometry.forEach(item => item.dispose());
  textures.forEach(item => item.dispose());
}
