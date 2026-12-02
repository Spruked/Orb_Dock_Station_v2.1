import React, { useState, useEffect, useRef } from 'react';
import { diagnostics } from '../services/api';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import DiagnosticChat from '../components/DiagnosticChat';
import LiveTestControls from '../components/LiveTestControls';

export default function Diagnostics() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [clock, setClock] = useState(Date.now());
  const [activeSection, setActiveSection] = useState('');
  useEffect(() => {
    let active = true, timer;
    async function load() {
      try { const result = await diagnostics.snapshot(); if (active) { setData(result); setError(''); } }
      catch { if (active) setError('Telemetry unavailable; previous measurements may be stale.'); }
      if (active) timer = setTimeout(load, 5000);
    }
    load();
    const tick = setInterval(() => setClock(Date.now()), 1000);
    return () => { active = false; clearTimeout(timer); clearInterval(tick); };
  }, []);
  const sections = Object.entries(data?.sections || {});
  const selected = sections.find(([section]) => section === activeSection)?.[0] || sections[0]?.[0] || '';
  const selectedMeasurements = selected ? data?.sections?.[selected] || {} : {};
  const contextCapturedAt = data?.collected_at || '';
  const [chatDetached, setChatDetached] = useState(() => { try { return localStorage.getItem('orb-chat-detached') === '1'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem('orb-chat-detached', chatDetached ? '1' : '0'); } catch {} }, [chatDetached]);
  useEffect(() => {
    if (!isTauri()) return undefined;
    const subscription = listen('dock:conversation-reattached', () => setChatDetached(false));
    // The window itself is the truth: if it was closed, the conversation is back here.
    const check = setInterval(() => {
      void invoke('conversation_detached').then(open => { if (!open) setChatDetached(false); }).catch(() => {});
    }, 1500);
    return () => { clearInterval(check); void subscription.then(stop => stop()).catch(() => {}); };
  }, []);
  async function detachChat(sessionId) {
    try {
      if (isTauri()) await invoke('detach_conversation', { sessionId });
      else window.open(`${window.location.pathname}?view=conversation&session=${encodeURIComponent(sessionId)}`, 'cali-conversation', 'width=560,height=780');
      setChatDetached(true);
    } catch (reason) { setError(`The conversation could not be detached: ${String(reason)}`); }
  }
  async function reattachChat() {
    try { if (isTauri()) await invoke('reattach_conversation'); } catch { /* the window may already be closed */ }
    setChatDetached(false);
  }
  return <div className="p-6 diagnostics-workspace" style={{ width: '100%', maxWidth: 'none', boxSizing: 'border-box' }}>
    <h1>Diagnostics</h1><p className="text-secondary">Measured evidence and explicit unknowns. Refreshes every five seconds.</p>
    <LiveTestControls />
    {error && <p role="alert">{error}</p>}{!data && <p>Measurements: unknown</p>}
    {sections.length > 0 && <div className="diagnostic-tabs" role="tablist" aria-label="Diagnostic sections">
      {sections.map(([section]) => <button key={section} role="tab" aria-selected={selected === section}
        className={`diagnostic-tab ${selected === section ? 'diagnostic-tab-active' : ''}`}
        onClick={() => setActiveSection(section)}>{section}</button>)}
    </div>}
    {sections.filter(([section]) => section === selected).map(([section, metrics]) => <section className="card mb-4" key={section}>
      <h2 className="card-title">{section}</h2><div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', textAlign: 'left' }}><thead><tr><th aria-label="Health" /><th>Measurement</th><th>Value</th><th>Measured / age</th><th>Source</th></tr></thead>
      <tbody>{Object.entries(metrics).map(([key, item]) => {
        const measuredAt = item.measured_at ? Date.parse(item.measured_at) : NaN;
        const age = Number.isNaN(measuredAt) ? null : Math.max(0, (clock - measuredAt) / 1000);
        const stale = age !== null && age > data.stale_after_seconds;
        const known = item.status === 'measured' && item.value !== null;
        const healthy = known && !stale && item.value !== false && item.value !== 'false' && item.value !== 'disabled';
        const reason = item.reason || (healthy ? 'Verified measurement' : known ? 'Measured unhealthy or disabled' : 'No verified measurement');
        return <tr key={key} title={reason}>
          <td style={{ padding: '8px 6px', width: 28 }}><span className={`health-light ${healthy ? 'health-light-green' : 'health-light-red'}`} aria-label={healthy ? 'healthy' : 'not healthy'} /></td>
          <td style={{ padding: '8px 6px' }}>{key.replaceAll('_', ' ')}</td>
          <td>{!known ? 'unknown' : stale ? 'unknown (stale)' : typeof item.value === 'object' ? JSON.stringify(item.value) : String(item.value)}</td>
          <td>{age === null ? 'unknown' : <>{new Date(measuredAt).toLocaleString()} / {Math.floor(age)}s{stale && <div>Last value: {JSON.stringify(item.value)}</div>}</>}</td>
          <td>{item.source}</td></tr>;
      })}</tbody></table></div></section>)}
    {chatDetached ? <section className="card diagnostics-chat" aria-label="CALI Admin Diagnostic Chat">
      <div className="card-header"><div>
        <h2 className="card-title">CALI Admin Diagnostic Chat</h2>
        <div className="text-xs text-muted" style={{ marginTop: 4 }}>The conversation is open in its own window (same session).</div>
      </div><div className="flex gap-2 items-center"><button className="btn btn-ghost" type="button" onClick={() => void reattachChat()}>Reattach here</button></div></div>
    </section> : <DiagnosticChat selected={selected} contextCapturedAt={contextCapturedAt} selectedMeasurements={selectedMeasurements} onDetach={detachChat} />}
  </div>;
}
