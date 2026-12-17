type Mode = 'websocket' | 'webrtc';

export async function benchmarkController(transport: Mode, rate = 60, samples = 180) {
  if (![60, 100].includes(rate) || !Number.isSafeInteger(samples) || samples < 1 || samples > 600) {
    throw new Error('Use 60 or 100 Hz and 1–600 samples');
  }
  const sent = new Map<number, number>();
  const results: { sequence: number; rtt: number }[] = [];
  const inputTimes: Record<Mode, number[]> = { websocket: [], webrtc: [] };
  const base = Math.floor(performance.timeOrigin + performance.now()) * 1024;
  let notSent = 0;
  let latest = -1;
  let reordered = 0;
  let frames = 0;
  let frame = 0;
  let staleEvents = 0;
  const echo = (event: Event) => {
    const sequence = (event as CustomEvent<number>).detail;
    const start = sent.get(sequence);
    if (start === undefined) return;
    sent.delete(sequence);
    if (sequence < latest) reordered++;
    latest = Math.max(latest, sequence);
    results.push({ sequence, rtt: performance.now() - start });
  };
  const onStale = () => { staleEvents++; };
  const onInput = (event: Event) => {
    const { transport, receivedAt } = (event as CustomEvent<{ transport: Mode; receivedAt: number }>).detail;
    inputTimes[transport].push(receivedAt);
  };
  const countFrame = () => { frames++; frame = requestAnimationFrame(countFrame); };
  const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
  window.addEventListener('gyro-controller-echo', echo);
  window.addEventListener('gyro-controller-stale', onStale);
  window.addEventListener('gyro-controller-input', onInput);
  frame = requestAnimationFrame(countFrame);
  const started = performance.now();
  let sendingSeconds = 0;
  try {
    for (let index = 0; index < samples; index++) {
      await wait(Math.max(0, started + index * 1000 / rate - performance.now()));
      const sequence = base + index;
      sent.set(sequence, performance.now());
      if (!window.dispatchEvent(new CustomEvent('gyro-controller-probe', { cancelable: true, detail: { sequence, transport } }))) {
        sent.delete(sequence);
        notSent++;
      }
    }
    sendingSeconds = (performance.now() - started) / 1000;
    if (sent.size) await wait(1000);
  } finally {
    cancelAnimationFrame(frame);
    window.removeEventListener('gyro-controller-echo', echo);
    window.removeEventListener('gyro-controller-stale', onStale);
    window.removeEventListener('gyro-controller-input', onInput);
  }
  const ordered = results.sort((a, b) => a.sequence - b.sequence);
  const sorted = ordered.map(item => item.rtt).sort((a, b) => a - b);
  const differences = ordered.slice(1).map((item, index) => Math.abs(item.rtt - ordered[index].rtt));
  const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  const quantile = (values: number[], fraction: number) => values[Math.ceil(values.length * fraction) - 1] ?? null;
  const summarizeInput = (times: number[]) => {
    const gaps = times.slice(1).map((time, index) => time - times[index]).sort((a, b) => a - b);
    return { received: times.length, p95GapMs: quantile(gaps, .95), maxGapMs: gaps.at(-1) ?? null };
  };
  const sentCount = samples - notSent;
  return { transport, requestedHz: rate, actualHz: samples / sendingSeconds,
    attempted: samples, notSent, sent: sentCount, received: sorted.length,
    missingRate: sentCount ? sent.size / sentCount : null, reorderedRate: sorted.length ? reordered / sorted.length : null,
    medianMs: quantile(sorted, .5), meanMs: mean(sorted), p95Ms: quantile(sorted, .95), p99Ms: quantile(sorted, .99),
    jitterMs: mean(differences), staleEvents, browserFPS: frames * 1000 / (performance.now() - started),
    liveInput: { websocket: summarizeInput(inputTimes.websocket), webrtc: summarizeInput(inputTimes.webrtc) } };
}
