import { MathUtils, Vector3, type PerspectiveCamera } from 'three';

export const wrapAngle = (radians: number) => Math.atan2(Math.sin(radians), Math.cos(radians));

type RoadGuide = { heading: number; aheadHeading: number };

export function createChaseCamera(camera: PerspectiveCamera) {
  const forward = new Vector3();
  const look = new Vector3();
  let orbitHeading: number | undefined;
  let speedBlend = 0;
  let roadPeek = 0;

  return (elapsed: number, carPosition: Vector3, carHeading: number, speed: number, guide?: RoadGuide) => {
    const targetSpeedBlend = MathUtils.clamp(speed / 65, 0, 1);
    if (orbitHeading === undefined) {
      orbitHeading = carHeading;
      speedBlend = targetSpeedBlend;
    }
    orbitHeading += wrapAngle(carHeading - orbitHeading) * (1 - Math.exp(-elapsed * 9));
    speedBlend = MathUtils.damp(speedBlend, targetSpeedBlend, 3, elapsed);

    const alignment = guide ? Math.abs(wrapAngle(carHeading - guide.heading)) : Math.PI;
    const guideWeight = 1 - MathUtils.smoothstep(alignment, MathUtils.degToRad(20), MathUtils.degToRad(55));
    const maxPeek = MathUtils.degToRad(13);
    const desiredPeek = guide
      ? MathUtils.clamp(wrapAngle(guide.aheadHeading - carHeading) * .45, -maxPeek, maxPeek) * guideWeight
      : 0;
    roadPeek = MathUtils.damp(roadPeek, desiredPeek, 7, elapsed);

    // Use one filtered heading for the orbit and the aim so a quick correction does not whip the view.
    forward.set(Math.sin(orbitHeading), 0, Math.cos(orbitHeading));
    camera.position.copy(carPosition).addScaledVector(forward, -11 - speedBlend * .9);
    camera.position.y += 5.9 + speedBlend * .4;

    const aimHeading = orbitHeading + roadPeek;
    const aimDistance = 12 + speedBlend * 4;
    look.set(Math.sin(aimHeading) * aimDistance, 1.2, Math.cos(aimHeading) * aimDistance).add(carPosition);
    camera.lookAt(look);

    const fov = 65 + speedBlend * 6;
    if (Math.abs(camera.fov - fov) >= .05) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  };
}
