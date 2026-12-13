import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { center, depth, exit, marbleRadius, start, wallHeight, walls, width } from './maze.ts';
import type { Tilt } from './physics.ts';

function woodTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const context = canvas.getContext('2d')!;
  const pixels = context.createImageData(canvas.width, canvas.height);
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const phase = y + 2.9 * Math.sin(x * 0.012 + y * 0.031) + 0.8 * Math.sin(x * 0.041 + y * 0.09);
      const grain = 9 * Math.sin(phase * 2.5) + 7 * Math.sin(phase * 0.29)
        + 4 * Math.sin(phase * 0.8) + 3 * Math.sin(x * 12.9898 + y * 78.233);
      const index = (y * canvas.width + x) * 4;
      pixels.data.set([158 + grain, 111 + grain * 0.83, 69 + grain * 0.6, 255], index);
    }
  }
  context.putImageData(pixels, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function createScene(host: HTMLElement) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.domElement.setAttribute('aria-label', '3D wooden marble maze with a green exit');
  renderer.domElement.setAttribute('role', 'img');
  host.append(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-8, 8, 6, -6, 0.1, 60);
  camera.position.set(0, 13, 11);
  camera.lookAt(0, 0, 0);
  const board = new THREE.Group();
  scene.add(board);
  const environment = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environmentTarget = pmrem.fromScene(environment, 0.07);
  environment.dispose();
  pmrem.dispose();
  scene.environment = environmentTarget.texture;
  scene.environmentIntensity = 0.48;

  const wood = woodTexture();
  const deckMaterial = new THREE.MeshStandardMaterial({ map: wood, color: '#c69465', roughness: 0.72 });
  const wallMaterial = new THREE.MeshStandardMaterial({ map: wood, color: '#ffd6a4', roughness: 0.592 });
  const baseMaterial = new THREE.MeshStandardMaterial({ map: wood, color: '#8c5a45', roughness: 0.58 });
  function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) {
    const object = new THREE.Mesh(geometry, material);
    object.position.set(x, y, z);
    object.castShadow = true;
    object.receiveShadow = true;
    board.add(object);
    return object;
  }
  mesh(new RoundedBoxGeometry(width + 0.82, 0.46, depth + 0.82, 3, 0.12), baseMaterial, 0, -0.27, 0);
  mesh(new RoundedBoxGeometry(width + 0.47, 0.17, depth + 0.47, 3, 0.07), deckMaterial, 0, -0.085, 0);
  const wallGroups = new Map<string, typeof walls>();
  for (const wall of walls) {
    const key = [wall.width, wall.depth].join('/');
    const group = wallGroups.get(key);
    if (group) group.push(wall);
    else wallGroups.set(key, [wall]);
  }
  const transform = new THREE.Matrix4();
  for (const group of wallGroups.values()) {
    const { width, depth } = group[0];
    const geometry = new RoundedBoxGeometry(width, wallHeight, depth, 2, 0.028);
    const instances = new THREE.InstancedMesh(geometry, wallMaterial, group.length);
    group.forEach((wall, index) => {
      instances.setMatrixAt(index, transform.makeTranslation(wall.x, wallHeight / 2, wall.z));
    });
    instances.castShadow = true;
    instances.receiveShadow = true;
    board.add(instances);
  }

  function marker(cell: typeof start, color: number, name: string, glow = false) {
    const { x, z } = center(cell);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.40, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: glow ? 0.94 : 0.66 }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.012, z);
    board.add(ring);

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const context = canvas.getContext('2d')!;
    if (glow) {
      const gradient = context.createRadialGradient(128, 128, 14, 128, 128, 124);
      gradient.addColorStop(0, 'rgba(160, 246, 87, .57)');
      gradient.addColorStop(1, 'rgba(160, 246, 87, 0)');
      context.fillStyle = gradient;
      context.fillRect(0, 0, 256, 256);
    }
    context.fillStyle = glow ? '#edffcb' : '#ffe0b6';
    context.strokeStyle = '#423321';
    context.lineWidth = 4;
    context.lineJoin = 'round';
    context.font = 'bold 37px monospace';
    context.textAlign = 'center';
    const labelY = glow ? 242 : 42;
    context.strokeText(name, 128, labelY);
    context.fillText(name, 128, labelY);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(1.24, 1.24),
      new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }));
    decal.rotation.x = -Math.PI / 2;
    decal.position.set(x, 0.014, z);
    board.add(decal);
  }
  marker(start, 0xf5c88f, 'START');
  marker(exit, 0xc1ff8a, 'EXIT', true);
  const marble = mesh(new THREE.SphereGeometry(marbleRadius, 40, 28),
    new THREE.MeshStandardMaterial({ color: '#dae4ee', metalness: 1, roughness: 0.24 }), 0, marbleRadius, 0);

  scene.add(new THREE.HemisphereLight(0xececff, 0x403224, 1.15));
  const key = new THREE.DirectionalLight(0xffe3c1, 3.12);
  key.position.set(-5, 9, -5);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -10, right: 10, top: 9, bottom: -9, near: 0.5, far: 26 });
  key.shadow.normalBias = 0.025;
  key.shadow.blurSamples = 10;
  key.shadow.radius = 3;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xbfcfff, 1.15);
  fill.position.set(4, 5, 6);
  scene.add(fill);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), new THREE.ShadowMaterial({ opacity: 0.38 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -2.7;
  ground.receiveShadow = true;
  scene.add(ground);

  const resize = () => {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    const aspect = w / h;
    const halfHeight = Math.max(4.35, 7.2 / aspect);
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();

  return {
    render(position: THREE.Vector3, rotation: THREE.Quaternion, tilt: Tilt) {
      marble.position.copy(position);
      marble.quaternion.copy(rotation);
      board.rotation.set(-tilt.pitch, 0, -tilt.roll);
      renderer.render(scene, camera);
    },
    dispose() {
      observer.disconnect();
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      const textures = new Set<THREE.Texture>();
      scene.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        if (object instanceof THREE.InstancedMesh) object.dispose();
        geometries.add(object.geometry);
        for (const material of [object.material].flat()) {
          materials.add(material);
          if (material.map) textures.add(material.map);
        }
      });
      geometries.forEach(geometry => geometry.dispose());
      materials.forEach(material => material.dispose());
      textures.forEach(texture => texture.dispose());
      environmentTarget.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
