import type { ReactNode } from 'react';

export type PairingInfo = { version: 1; address: string | null; sessionId: string; qr: string | null };
export type ConnectionState = 'starting' | 'offline' | 'waiting' | 'connected' | 'busy';

const statusLabels: Record<ConnectionState, string> = {
  starting: 'Starting', offline: 'Relay offline', waiting: 'Keyboard ready',
  connected: 'iPhone connected', busy: 'Game already open',
};

export function ConnectionBadge({ state }: { state: ConnectionState }) {
  return <span className="connection-badge" data-state={state}><i />{statusLabels[state]}</span>;
}

export function Pairing({ info, state, game = 'maze', children }: { info?: PairingInfo; state: ConnectionState; game?: 'maze' | 'race'; children?: ReactNode }) {
  return <section className="pairing" aria-labelledby="pairing-title">
    <div className="pairing-heading"><span className="phone-icon" aria-hidden="true" /><h2 id="pairing-title">iPhone controller</h2></div>
    <p>{game === 'race' ? 'Open the Race tab in Gyro Controller. Tilt to steer and hold a pedal to accelerate or brake.'
      : state === 'connected' ? 'Tilt your phone to steer. Calibrate for your grip from the controller app.'
      : 'Scan with Gyro Controller to steer with motion and feel wall impacts.'}</p>
    {info?.qr
      ? <div className="qr-wrap"><img src={info.qr} alt="Gyro Controller pairing QR code" /></div>
      : <div className="qr-empty">{info ? 'Set GYRO_LAN_HOST to enable the pairing QR.' : 'Waiting for pairing details…'}</div>}
    {info?.address && <div className="manual-pairing">
      <span>Manual pairing</span>
      <code>{info.address}</code>
      <code className="pairing-code">{info.sessionId}</code>
    </div>}
    {children}
  </section>;
}
