export type DriveState = { speed: number; brakeHold: number; stoppedHold: number };

export function stepDrive(
  state: DriveState, throttle: boolean, brake: boolean, offTrack: boolean,
  car: { acceleration: number; speed: number }, dt: number,
) {
  const brakeHold = brake ? state.brakeHold + dt : 0;
  const pressure = brake ? Math.min(1, .28 + brakeHold / .68) : 0;
  const stoppedHold = brake && !throttle && state.speed <= 0 ? state.stoppedHold + dt : 0;
  const reverse = brake && !throttle && (state.speed < 0 || stoppedHold >= .42);
  const traction = offTrack ? .62 : 1;
  let speed = state.speed;

  if (reverse) {
    speed = Math.max(offTrack ? -6 : -10, speed - 7 * traction * dt);
  } else if (brake) {
    const reduction = Math.min(Math.abs(speed), 36 * pressure * dt);
    speed -= Math.sign(speed) * reduction;
  } else if (throttle) {
    const limit = offTrack ? 16 : car.speed;
    speed += speed > limit ? -Math.min(speed - limit, 24 * dt)
      : Math.min(limit - speed, car.acceleration * traction * dt);
  } else {
    speed -= Math.sign(speed) * Math.min(Math.abs(speed), (offTrack ? 11 : 5) * dt);
  }

  return { speed, brakeHold, stoppedHold, pressure };
}


export function steeringFromRoll(roll: number) {
  // Right is positive on the phone and negative around the car's world Y axis.
  return -roll * (.55 + .45 * Math.abs(roll));
}

export function steeringRate(speed: number, offTrack: boolean, maximum: number) {
  const lowSpeed = Math.max(-1, Math.min(1, speed / 3));
  return maximum * lowSpeed * (offTrack ? .8 : 1) / (1 + (speed / 55) ** 2);
}
