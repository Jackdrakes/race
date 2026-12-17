import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import monzaOpeningUrl from '../../assets/monza-opening.glb?url';
import { ConnectionBadge, Pairing, type ConnectionState, type PairingInfo } from '../components/Pairing.tsx';
import { connectGame } from '../network/gameConnection.ts';
import { CircuitMap } from './CircuitMap.tsx';
import { cars, disposeObject, loadCar } from './garage.ts';
import { createRace, type RaceReadout } from './race.ts';
import { createRaceSound } from './sound.ts';
import { corners, createTrack, exportRoad, monza, monzaOpeningEndSample, parseCircuit, type Circuit, type TrackPoint } from './track.ts';
import './racing.css';

const key = 'gyro.race.circuit.v1';
const timeLabel = (seconds: number) => {
  const ms = Math.floor(seconds * 1000);
  return Math.floor(ms / 60_000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0') + '.' + String(ms % 1000).padStart(3, '0');
};

function restore(): Circuit {
  try {
    const value = localStorage.getItem(key);
    return value ? parseCircuit(JSON.parse(value)) : monza;
  } catch { return monza; }
}

function download(content: string, filename: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function RacingPage() {
  const [circuit, setCircuit] = useState(restore);
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState(-1);
  const [panel, setPanel] = useState<'track' | 'garage'>('track');
  const [carIndex, setCarIndex] = useState(0);
  const [customCar, setCustomCar] = useState('');
  const [heading, setHeading] = useState(0);
  const [loadingCar, setLoadingCar] = useState(false);
  const [loadingTrack, setLoadingTrack] = useState(false);
  const [trackLoadFailed, setTrackLoadFailed] = useState(false);
  const [laps, setLaps] = useState(2);
  const [race, setRace] = useState<number | null>(null);
  const [readout, setReadout] = useState<RaceReadout>();
  const [connection, setConnection] = useState<ConnectionState>('starting');
  const [transport, setTransport] = useState('');
  const [rtcInfo, setRTCInfo] = useState<{ candidate?: string; setupMs?: number }>({});
  const [benchmarkReport, setBenchmarkReport] = useState('');
  const [benchmarkBusy, setBenchmarkBusy] = useState(false);
  const benchmarkEnabled = new URLSearchParams(location.search).has('controllerBenchmark');
  const [pairing, setPairing] = useState<PairingInfo>();
  const controller = useRef<ReturnType<typeof connectGame>>(undefined);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const sound = useRef<ReturnType<typeof createRaceSound>>(undefined);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(true);
  const model = useRef<Object3D>(undefined);
  const trackSection = useRef<Object3D>(undefined);
  const trackRequest = useRef<AbortController>(undefined);
  const view = useRef<HTMLDivElement>(null);
  const circuitInput = useRef<HTMLInputElement>(null);
  const carInput = useRef<HTMLInputElement>(null);
  const track = useMemo(() => createTrack(circuit), [circuit]);
  const car = cars[carIndex];
  const stock = circuit.name === monza.name && circuit.points.length === monza.points.length;
  const defaultLayout = stock && circuit.width === monza.width && circuit.points.every((point, index) =>
    point.x === monza.points[index].x && point.z === monza.points[index].z);
  const filename = circuit.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'gyro-circuit';

  useEffect(() => { document.title = 'Race Lab · Gyro'; }, []);
  async function measureController(path: 'websocket' | 'webrtc', rate: number) {
    setBenchmarkBusy(true);
    try {
      const { benchmarkController } = await import('../network/controllerBenchmark.ts');
      const report = await benchmarkController(path, rate);
      setBenchmarkReport(JSON.stringify(path === 'webrtc' ? { ...report, ...rtcInfo } : report, null, 2));
    } catch (error) {
      setBenchmarkReport(error instanceof Error ? error.message : 'Benchmark failed');
    } finally {
      setBenchmarkBusy(false);
    }
  }
  useEffect(() => {
    const network = connectGame({
      game: 'race',
      onPairing: setPairing,
      onConnection: setConnection,
      onTransport(name, candidate, setupMs) {
        setTransport(candidate ? `${name} (${candidate})` : name);
        setRTCInfo({ candidate, setupMs });
      },
      onReset: () => setRace(current => current === null ? null : current + 1),
    });
    controller.current = network;
    return () => { controller.current = undefined; network.dispose(); };
  }, []);
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(circuit)); setSaved(true); }
    catch { setSaved(false); }
  }, [circuit]);
  useEffect(() => () => {
    if (model.current) disposeObject(model.current);
    trackRequest.current?.abort();
    if (trackSection.current) disposeObject(trackSection.current);
    sound.current?.dispose();
    sound.current = undefined;
  }, []);
  useEffect(() => {
    controller.current?.publish({ status: 'ready', elapsedTime: 0 });
    if (race === null) return;
    setReadout(undefined);
    if (!view.current) return;
    try {
      const disposeRace = createRace(view.current, circuit, car, laps, model.current, heading * Math.PI / 180,
        defaultLayout ? trackSection.current : undefined,
        readout => {
          setReadout(readout);
          sound.current?.update({ ...readout, speed: readout.speed / 3.6, active: !readout.finished && !document.hidden });
          controller.current?.publish({
            status: readout.finished ? 'completed' : readout.countdown ? 'ready' : 'playing',
            elapsedTime: readout.time,
          });
        }, () => controller.current?.readInput(), (effect, intensity, sharpness) => {
          controller.current?.effect(effect, intensity, sharpness);
          if (effect === 'collision') sound.current?.crash(intensity);
        });
      const silence = () => sound.current?.update({ speed: 0, throttle: false, offTrack: false, active: false });
      const onVisibility = () => { if (document.hidden) silence(); };
      document.addEventListener('visibilitychange', onVisibility);
      return () => {
        document.removeEventListener('visibilitychange', onVisibility);
        disposeRace();
        silence();
      };
    }
    catch {
      setRace(null);
      setError('The 3D race could not start. Enable WebGL 2 and try again.');
    }
  }, [race, circuit, car, laps, heading, defaultLayout]);

  async function importCircuit(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 100_000) throw new Error('This file is too large for a Gyro circuit.');
      setCircuit(parseCircuit(JSON.parse(await file.text())));
      setSelected(-1);
      setEditing(false);
      setError('');
    } catch (error) { setError(error instanceof Error ? error.message : 'The circuit could not be opened.'); }
  }

  async function importCar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setLoadingCar(true);
    setError('');
    try {
      if (file.size > 25_000_000) throw new Error('Choose a GLB under 25 MB.');
      const incoming = await loadCar(file);
      if (model.current) disposeObject(model.current);
      model.current = incoming;
      setCustomCar(file.name);
      setHeading(0);
    } catch (error) { setError(error instanceof Error ? error.message : 'The car could not be opened.'); }
    finally { setLoadingCar(false); }
  }

  function useBuiltIn(index: number) {
    if (model.current) disposeObject(model.current);
    model.current = undefined;
    setCustomCar('');
    setCarIndex(index);
    setHeading(0);
  }

  function movePoint(index: number, point: TrackPoint) {
    const next = { x: Math.round(Math.max(20, Math.min(820, point.x))), z: Math.round(Math.max(20, Math.min(410, point.z))) };
    setCircuit(current => {
      if ([-1, 1].some(offset => {
        const nearby = current.points[(current.points.length + index + offset) % current.points.length];
        return Math.hypot(nearby.x - next.x, nearby.z - next.z) < 4;
      })) return current;
      return { ...current, points: current.points.map((p, i) => i === index ? next : p) };
    });
  }

  function addPoint() {
    const index = selected >= 0 ? selected : 0;
    setCircuit(current => {
      const a = current.points[index], b = current.points[(index + 1) % current.points.length];
      const points = [...current.points];
      points.splice(index + 1, 0, { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
      return { ...current, points };
    });
    setSelected(index + 1);
  }

  function removePoint() {
    setCircuit(current => ({ ...current, points: current.points.filter((_, i) => i !== selected) }));
    setSelected(-1);
  }

  function setAudio(enabled: boolean) {
    try {
      if (enabled) sound.current ??= createRaceSound();
      sound.current?.setEnabled(enabled);
    } catch {
      setSoundEnabled(false);
    }
  }

  async function start(useGeneratedTrack = false) {
    if (trackRequest.current) return;
    setTrackLoadFailed(false);
    try {
      parseCircuit(circuit);
      setError('');
      setAudio(soundEnabled);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Check the circuit before starting.');
      return;
    }
    if (defaultLayout && !useGeneratedTrack && !trackSection.current) {
      const request = new AbortController();
      trackRequest.current = request;
      setLoadingTrack(true);
      try {
        const response = await fetch(monzaOpeningUrl, { signal: request.signal });
        if (!response.ok) throw new Error('Track download failed.');
        const { scene } = await new GLTFLoader().parseAsync(await response.arrayBuffer(), '');
        if (request.signal.aborted) {
          disposeObject(scene);
          return;
        }
        trackSection.current = scene;
      } catch {
        if (!request.signal.aborted) setTrackLoadFailed(true);
        return;
      } finally {
        trackRequest.current = undefined;
        if (!request.signal.aborted) setLoadingTrack(false);
      }
    }
    setRace(0);
  }

  return <div className="rl">
    <header className="rl-top">
      <div className="rl-top-inner">
        <a href="/" className="rl-brand"><img src="/gyro.svg" alt="" /> GYRO <span>/</span> <strong>RACE LAB</strong></a>
        <nav aria-label="Gyro games"><a href="/">Marble Maze</a><a href="/race" aria-current="page">Race Lab</a></nav>
      </div>
    </header>
    <main className="rl-shell">
      <div className="rl-heading">
        <div>
          <div className="rl-location"><span />{stock ? 'MONZA, ITALY' : 'CUSTOM CIRCUIT'}</div>
          <h1>{circuit.name}</h1>
          <p>{stock ? 'Autodromo Nazionale Monza · GP layout study' : 'Custom layout · Closed circuit'}</p>
        </div>
        <div className="rl-actions">
          <details className="rl-pairing">
            <summary className="rl-button">Controller <ConnectionBadge state={connection} /></summary>
            <Pairing info={pairing} state={connection} game="race">
              {transport && <div className="rl-timing"><span>Input {transport}</span></div>}
              {benchmarkEnabled && <>
                {[60, 100].map(rate => <div className="rl-timing" key={rate}>
                  <button disabled={benchmarkBusy || connection !== 'connected'} onClick={() => void measureController('websocket', rate)}>WebSocket {rate} Hz</button>
                  <button disabled={benchmarkBusy || !transport.startsWith('WebRTC') || transport === 'WebRTC connecting'} onClick={() => void measureController('webrtc', rate)}>WebRTC {rate} Hz</button>
                </div>)}
                {benchmarkReport && <pre>{benchmarkReport}</pre>}
              </>}
              {race !== null && <div className="rl-timing">
                <span>Browser {readout?.timing ? Math.round(readout.timing.framesPerSecond) + ' FPS' : '—'}</span>
                <span>Physics {readout?.finished ? 'Stopped' : readout?.timing ? Math.round(readout.timing.stepsPerSecond) + ' / 120 Hz' : '— / 120 Hz'}</span>
              </div>}
            </Pairing>
          </details>
          <button className="rl-button" aria-pressed={soundEnabled} onClick={() => {
            setSoundEnabled(!soundEnabled);
            setAudio(!soundEnabled);
          }}>{soundEnabled ? 'Sound on' : 'Sound off'}</button>
          {race === null ? <>
            <button className="rl-button" onClick={() => { setEditing(!editing); setPanel('track'); }} aria-pressed={editing} disabled={loadingTrack}>{editing ? 'Done editing' : 'Edit circuit'}</button>
            <button className="rl-button rl-primary" onClick={() => void start()} disabled={loadingCar || loadingTrack}>Start race <span aria-hidden="true">↗</span></button>
          </> : <>
            <button className="rl-button" onClick={() => { setRace(null); setReadout(undefined); }}>Back to planner</button>
            <button className="rl-button rl-primary" onClick={() => setRace(race + 1)}>Restart race</button>
          </>}
        </div>
      </div>
      {error && <p className="rl-error" role="alert">{error}</p>}
      {loadingTrack && <p role="status">Loading Monza track…</p>}
      {trackLoadFailed && defaultLayout && race === null && <>
        <p className="rl-error" role="alert">The Monza track could not be loaded. Start race to retry, or use the generated track.</p>
        <button className="rl-button" onClick={() => void start(true)} disabled={loadingCar}>Start with generated track</button>
      </>}
      {race === null ? <div className="rl-grid" inert={loadingTrack}>
        <section className="rl-card rl-stage" aria-label="Circuit planner">
          <div className="rl-section-heading">
            <div><span className="rl-section-icon" aria-hidden="true">◈</span><strong>Circuit map</strong></div>
            <span className="rl-tag">{editing ? 'EDIT MODE' : 'TOP VIEW'}</span>
          </div>
          <div className="rl-map-frame">
            <CircuitMap circuit={circuit} editing={editing} selected={selected} onSelect={setSelected} onMove={movePoint} />
            <span className="rl-map-caption"><i /> {editing ? 'Drag a control point to shape the circuit' : 'Racing surface'}</span>
          </div>
          <div className="rl-map-footer">
            <div className="rl-stat"><span>SIM LAP DISTANCE</span><strong>{(track.length / 1000).toFixed(2)} <small>km</small></strong></div>
            <div className="rl-stat"><span>TRACK WIDTH</span><strong>{circuit.width} <small>m</small></strong></div>
            <div className="rl-stat"><span>CONTROL POINTS</span><strong>{circuit.points.length}</strong></div>
          </div>
        </section>
        <aside className="rl-side">
          <div className="rl-tabs" aria-label="Planner tools">
            <button aria-pressed={panel === 'track'} onClick={() => setPanel('track')}>Circuit</button>
            <button aria-pressed={panel === 'garage'} onClick={() => setPanel('garage')}>Garage</button>
          </div>
          {panel === 'track' ? <section className="rl-card rl-tools">
            <h2>{editing ? 'Layout controls' : 'Circuit plan'}</h2>
            {editing ? <>
              <label className="rl-field">Circuit name
                <input value={circuit.name} maxLength={60}
                  onChange={event => setCircuit({ ...circuit, name: event.target.value })} />
              </label>
              <label className="rl-field"><span>Track width <output>{circuit.width} m</output></span>
                <input type="range" min="8" max="32" value={circuit.width}
                  onChange={event => setCircuit({ ...circuit, width: Number(event.target.value) })} />
              </label>
              <div className="rl-inline">
                <button className="rl-button" onClick={addPoint} disabled={circuit.points.length >= 120}>Add point</button>
                <button className="rl-button" onClick={removePoint} disabled={selected <= 0 || circuit.points.length <= 4}>Remove point</button>
              </div>
              {selected >= 0 && circuit.points[selected] && <div className="rl-coordinate">
                <span>{selected === 0 ? 'Start / finish' : 'Point ' + (selected + 1)}</span>
                <span>{Math.round(circuit.points[selected].x)} X · {Math.round(circuit.points[selected].z)} Z</span>
              </div>}
            </> : stock ? <ol className="rl-corners">
              {corners.map((corner, index) => <li key={corner.name}>
                <span>{String(index + 1).padStart(2, '0')}</span><div><strong>{corner.name}</strong><small>{corner.note}</small></div>
              </li>)}
            </ol> : <p className="rl-muted">Select Edit circuit to reposition points and set the road width.</p>}
            <div className="rl-files">
              <button onClick={() => circuitInput.current?.click()}>Import JSON <span>↑</span></button>
              <button onClick={() => download(JSON.stringify(circuit, null, 2), filename + '.json')}>Export JSON <span>↓</span></button>
              <button onClick={() => download(exportRoad(circuit), filename + '-road.obj')}>Export Blender mesh <span>↓</span></button>
              {defaultLayout && <button onClick={() => download(exportRoad(monza, monzaOpeningEndSample), 'monza-opening-road.obj')}>
                Export opening section <span>↓</span>
              </button>}
              {!defaultLayout && <button onClick={() => { setCircuit(monza); setSelected(-1); setError(''); }}>Restore Monza layout <span>↺</span></button>}
              <input ref={circuitInput} type="file" accept=".json,application/json" hidden onChange={importCircuit} />
            </div>
          </section> : <section className="rl-card rl-tools">
            <h2>Garage</h2>
            <p className="rl-muted">Pick a car independently of the circuit.</p>
            <div className="rl-cars">
              {cars.map((option, index) => <button key={option.id} onClick={() => useBuiltIn(index)}
                aria-pressed={!customCar && index === carIndex} disabled={loadingCar}>
                <span className={'rl-car-icon rl-car-' + option.id} style={{ color: option.color }} aria-hidden="true" />
                <span><strong>{option.name}</strong><small>{option.type} · {Math.round(option.speed * 3.6)} km/h</small></span>
              </button>)}
            </div>
            <div className="rl-files">
              <button onClick={() => carInput.current?.click()} disabled={loadingCar}>{loadingCar ? 'Loading model…' : 'Import car model (.glb)'} <span>↑</span></button>
              <input ref={carInput} type="file" accept=".glb,model/gltf-binary" hidden onChange={importCar} />
            </div>
            {customCar && <>
              <p className="rl-muted rl-model-name">{customCar} · {car.name} handling</p>
              <label className="rl-field"><span>Model rotation <output>{heading}°</output></span>
                <input type="range" min="-180" max="180" step="5" value={heading} onChange={event => setHeading(Number(event.target.value))} />
              </label>
            </>}
          </section>}
          <section className="rl-card rl-race-settings">
            <div><h2>Race setup</h2><p>{customCar ? 'Custom model' : car.name} · 3 rivals</p></div>
            <label>Laps <select value={laps} onChange={event => setLaps(Number(event.target.value))}>
              <option value={1}>1</option><option value={2}>2</option><option value={3}>3</option>
            </select></label>
          </section>
        </aside>
      </div> : <section className="rl-card rl-live" aria-label="Race">
        <div className="rl-race-hud">
          <div className="rl-stat"><span>POSITION</span><strong>{readout?.position ?? 4}<small> / 4</small></strong></div>
          <div className="rl-stat"><span>LAP</span><strong>{readout?.lap ?? 1}<small> / {laps}</small></strong></div>
          <div className="rl-stat"><span>TIME</span><strong>{timeLabel(readout?.time ?? 0)}</strong></div>
          <div className="rl-stat"><span>SPEED</span><strong>{readout?.speed ?? 0} <small>km/h{readout?.reversing ? ' · R' : ''}</small></strong></div>
        </div>
        <div className="rl-race-view">
          <div ref={view} className="rl-viewport" />
          {readout?.brakingBoard !== undefined && <div className="rl-braking-board">
            <span>Braking board</span>
            <strong>{readout.brakingBoard} m</strong>
          </div>}
          {!!readout?.countdown && <div className="rl-countdown" role="status">{readout.countdown}</div>}
          {readout?.offTrack && !readout.finished && <div className="rl-offroad">OFF TRACK <span>Steer back or hold brake to reverse</span></div>}
          {readout?.finished && <div className="rl-result">
            <div className="rl-card"><h2>Race complete</h2><p>P{readout.position} · {timeLabel(readout.time)}</p>
              <p>Best lap {timeLabel(readout.bestLap ?? readout.time)}</p>
              <button className="rl-button rl-primary" onClick={() => setRace(race + 1)}>Race again</button>
            </div>
          </div>}
        </div>
        <div className="rl-controls"><span><kbd>W</kbd> Accelerate</span><span><kbd>A</kbd> <kbd>D</kbd> Steer</span>
          <span><kbd>S</kbd> / <kbd>Space</kbd> Brake / hold at a stop to reverse</span><span>Arrow keys also work</span></div>
      </section>}
      <footer className="rl-footer">
        <span>{saved ? 'Circuit saved on this device' : 'Browser storage unavailable. Export JSON to save.'}</span>
        {stock && <a href="https://www.formula1.com/en/information/italy-autodromo-nazionale-monza.FiJN1jnQlRLeHqOxIt13m" target="_blank" rel="noreferrer">Real circuit reference ↗</a>}
      </footer>
    </main>
  </div>;
}
