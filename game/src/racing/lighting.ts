import { BackSide, Color, DirectionalLight, FogExp2, HemisphereLight, Mesh, ShaderMaterial, SphereGeometry, type Scene } from 'three';

export function lightRace(scene: Scene) {
  const horizon = new Color('#d5c7b5');
  scene.fog = new FogExp2(horizon, .0032);
  scene.add(new HemisphereLight('#dce9f8', '#7a7159', 2.05));

  const sun = new DirectionalLight('#ffe0b7', 2.25);
  sun.position.set(-70, 43, -48);
  scene.add(sun);

  const sky = new Mesh(new SphereGeometry(480, 24, 12), new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    uniforms: {
      horizon: { value: horizon },
      zenith: { value: new Color('#769ec5') },
      sunDirection: { value: sun.position.clone().normalize() },
    },
    vertexShader: `
      varying vec3 skyDirection;
      void main() {
        skyDirection = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 horizon;
      uniform vec3 zenith;
      uniform vec3 sunDirection;
      varying vec3 skyDirection;
      void main() {
        vec3 direction = normalize(skyDirection);
        float elevation = smoothstep(0.0, 0.7, direction.y);
        float glow = pow(max(dot(direction, sunDirection), 0.0), 14.0) * 0.13;
        gl_FragColor = vec4(mix(horizon, zenith, elevation) + glow * vec3(1.0, 0.68, 0.33), 1.0);
        #include <colorspace_fragment>
      }
    `,
    toneMapped: false,
  }));
  sky.renderOrder = -1;
  scene.add(sky);
  return sky;
}
