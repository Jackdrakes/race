import { useEffect, useRef, useState } from 'react';
import { ConnectionBadge, Pairing, type ConnectionState, type PairingInfo } from './components/Pairing.tsx';
import { startGame } from './game/loop.ts';
import { defaultMaxTilt, type GameState } from './game/physics.ts';

import { connectGame } from './network/gameConnection.ts';

export function formatTime(elapsed: number) {
  const tenths = Math.floor(elapsed * 10);
  return [Math.floor(tenths / 600), Math.floor(tenths / 10) % 60]
    .map(value => String(value).padStart(2, '0')).join(':') + '.' + tenths % 10;
}

export function App() {
  const host = useRef<HTMLDivElement>(null);
  const reset = useRef<() => void>(undefined);
  const tilt = useRef(defaultMaxTilt);
  const [state, setState] = useState<GameState>({ status: 'ready', elapsedTime: 0 });
  const [connection, setConnection] = useState<ConnectionState>('starting');
  const [pairing, setPairing] = useState<PairingInfo>();
  const [maximum, setMaximum] = useState(defaultMaxTilt);
  const [error, setError] = useState('');

  useEffect(() => {
    const abort = new AbortController();
    const network = connectGame({
      onPairing: setPairing,
      onConnection: setConnection,
      onReset: () => reset.current?.(),
    });
    startGame(host.current!, {
      readInput: network.readInput,
      maxTilt: () => tilt.current,
      onState: next => { setState(next); network.publish(next); },
      onEffect: network.effect,
    }, abort.signal).then(game => {
      if (game) reset.current = game.reset;
    }).catch(() => {
      if (!abort.signal.aborted) setError('The 3D maze could not start. Check that WebGL is enabled in your browser.');
    });
    return () => { abort.abort(); network.dispose(); };
  }, []);

  return <div className="shell">
    <header className="header">
      <a className="brand" href="/" aria-label="Gyro home"><img src="/gyro.svg" alt="" />GYRO</a>
      <div className="header-links"><a href="/race">Race Lab ↗</a><ConnectionBadge state={connection} /></div>
    </header>
    <main>
      <div className="page-heading">
        <div><h1>Marble Maze</h1><p>Guide the marble to the green exit.</p></div>
        <div className="clock"><span>Elapsed time</span><strong data-testid="elapsed">{formatTime(state.elapsedTime)}</strong></div>
      </div>
      <div className="game-layout">
        <section className="play" aria-label="Maze">
          <div className="stage">
            <div ref={host} className="canvas" />
            <div className="stage-label"><i />{state.status === 'ready' ? 'Ready' : state.status === 'playing' ? 'In play' : 'Complete'}</div>
            {error && <div className="stage-overlay"><p role="alert">{error}</p></div>}
            {state.status === 'completed' && <div className="stage-overlay">
              <div className="finish">
                <span className="finish-icon" aria-hidden="true">✓</span>
                <h2>Maze cleared</h2>
                <p>Finished in {formatTime(state.elapsedTime)}</p>
                <button className="primary" onClick={() => reset.current?.()}>Play again</button>
              </div>
            </div>}
          </div>
          <div className="controls">
            <div className="key-guide"><span>Steer</span><div className="key-group">
              <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></div><span className="key-or">or</span>
              <div className="key-group"><kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd></div>
            </div>
            <button className="reset" onClick={() => reset.current?.()}><span aria-hidden="true">↻</span> Reset <kbd>R</kbd></button>
          </div>
        </section>
        <aside className="sidebar">
          <Pairing info={pairing} state={connection} />
          <section className="tilt-settings">
            <label htmlFor="max-tilt">Maximum tilt <output>{maximum}°</output></label>
            <input id="max-tilt" type="range" min="6" max="22" value={maximum}
              onChange={event => { tilt.current = Number(event.target.value); setMaximum(tilt.current); }} />
          </section>
        </aside>
      </div>
    </main>
  </div>;
}
