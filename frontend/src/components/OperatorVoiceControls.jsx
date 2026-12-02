import React, { useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';

// Operator controls over CALI's voice. They are the operator's choices, never the system's:
// - Mute mic: she stops hearing (read-aloud, side conversation) but still speaks and texts.
// - Pause voice: she stops speaking now; replies keep arriving as text until Resume voice.
// - Cancel reply: stop what she is saying and drop replies still waiting to be spoken (their text stays).
// State shown here is what the Orb last reported, not an assumption.
export default function OperatorVoiceControls({ compact = false }) {
  const [metrics, setMetrics] = useState({});
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!isTauri()) return undefined;
    let active = true, timer;
    async function poll() {
      try { const result = await invoke('voice_status'); if (active) setMetrics(result || {}); }
      catch { if (active) setMetrics({}); }
      if (active) timer = setTimeout(poll, 1500);
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, []);
  const value = key => metrics['voice.client.' + key]?.value;
  const reported = metrics['voice.client.state']?.value !== undefined;
  const muted = value('muted') === true;
  const paused = value('voice_paused') === true;
  async function control(action) {
    setPending(action); setError('');
    try { await invoke('voice_control', { action }); }
    catch (reason) { setError(`${action} failed: ${String(reason)}`); }
    finally { setPending(''); }
  }
  if (!isTauri()) {
    return <div className="text-xs text-muted">Voice controls are available in the Dock Station desktop app.</div>;
  }
  return <div className="operator-voice-controls">
    <div className="flex gap-2 items-center" style={{ flexWrap: 'wrap' }}>
      <button type="button" className={`btn ${muted ? 'btn-danger' : 'btn-ghost'}`} disabled={Boolean(pending)} aria-pressed={muted}
        title="She stops hearing; she still speaks and texts" onClick={() => void control(muted ? 'unmute' : 'mute')}>
        {muted ? 'Mic muted · Unmute' : 'Mute mic'}
      </button>
      <button type="button" className={`btn ${paused ? 'btn-danger' : 'btn-ghost'}`} disabled={Boolean(pending)} aria-pressed={paused}
        title="Stop speaking now; replies still arrive as text" onClick={() => void control(paused ? 'start' : 'pause')}>
        {paused ? 'Voice paused · Resume' : 'Pause voice'}
      </button>
      <button type="button" className="btn btn-ghost" disabled={Boolean(pending)}
        title="Stop what she is saying and drop replies waiting to be spoken" onClick={() => void control('cancel')}>Cancel reply</button>
      {!compact && <span className="text-xs text-muted">{reported ? `Orb reports: ${value('state')}` : 'No current report from the Orb'}</span>}
    </div>
    {error && <div role="alert" className="text-danger text-xs" style={{ marginTop: 6 }}>{error}</div>}
  </div>;
}
