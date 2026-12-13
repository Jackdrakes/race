type DrivingSound = { speed: number; throttle: boolean; offTrack: boolean; active: boolean };

export function createRaceSound() {
  const context = new AudioContext();
  const output = context.createGain();
  output.gain.value = 0;
  output.connect(context.destination);

  const engine = context.createOscillator();
  const harmonic = context.createOscillator();
  const engineFilter = context.createBiquadFilter();
  const engineLevel = context.createGain();
  engine.type = 'sawtooth';
  harmonic.type = 'triangle';
  engineFilter.type = 'lowpass';
  engineFilter.Q.value = 1.2;
  engineLevel.gain.value = 0;
  engine.connect(engineFilter);
  harmonic.connect(engineFilter);
  engineFilter.connect(engineLevel).connect(output);
  engine.start();
  harmonic.start();

  const noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

  const tire = context.createBufferSource();
  const tireFilter = context.createBiquadFilter();
  const tireLevel = context.createGain();
  tire.buffer = noise;
  tire.loop = true;
  tireFilter.type = 'bandpass';
  tireFilter.Q.value = .85;
  tireLevel.gain.value = 0;
  tire.connect(tireFilter).connect(tireLevel).connect(output);
  tire.start();

  let enabled = false;
  let nextCrash = 0;
  return {
    setEnabled(value: boolean) {
      enabled = value;
      if (value && context.state === 'suspended') void context.resume().catch(() => {});
      output.gain.setTargetAtTime(value ? .48 : 0, context.currentTime, .035);
    },
    update({ speed, throttle, offTrack, active }: DrivingSound) {
      const now = context.currentTime;
      const movement = Math.abs(speed);
      const revs = 37 + movement * 2.15 + (throttle && active ? 10 : 0);
      engine.frequency.setTargetAtTime(revs, now, .06);
      harmonic.frequency.setTargetAtTime(revs * 2.02, now, .06);
      engineFilter.frequency.setTargetAtTime(190 + revs * (throttle ? 3.7 : 2.25), now, .085);
      engineLevel.gain.setTargetAtTime(active ? .046 + (throttle ? .052 : .017) : 0, now, .085);
      tireFilter.frequency.setTargetAtTime(260 + movement * 26, now, .07);
      tireLevel.gain.setTargetAtTime(active && offTrack ? Math.min(.2, movement * .012) : 0, now, .07);
    },
    crash(intensity: number) {
      const now = context.currentTime;
      if (!enabled || context.state !== 'running' || now < nextCrash) return;
      nextCrash = now + .15;
      const crunch = context.createBufferSource();
      const filter = context.createBiquadFilter();
      const level = context.createGain();
      crunch.buffer = noise;
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(3000, now);
      filter.frequency.exponentialRampToValueAtTime(300, now + .2);
      level.gain.setValueAtTime(.52 * intensity, now);
      level.gain.exponentialRampToValueAtTime(.001, now + .24);
      crunch.connect(filter).connect(level).connect(output);
      crunch.start(now);
      crunch.stop(now + .25);
      crunch.onended = () => { crunch.disconnect(); filter.disconnect(); level.disconnect(); };
    },
    dispose() {
      void context.close().catch(() => {});
    },
  };
}
