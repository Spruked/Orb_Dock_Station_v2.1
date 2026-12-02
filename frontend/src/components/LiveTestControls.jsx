import React, { useEffect, useMemo, useRef, useState } from 'react';
import { diagnostics } from '../services/api';

// The owner's experimental controls and independent view for testing CALI live.
// Nothing here operates a tool: switches set what she has, governance sets how far she may go,
// and the event stream and telemetry show what she actually did, as the runtimes measured it.

const TIERS = [
  ['none', 'None: nothing runs'],
  ['truth', 'Truth: read and recall only'],
  ['guidance', 'Guidance: also point, move, scroll'],
  ['action', 'Action: also navigate, click, type'],
  ['sensitive_action', 'Sensitive action'],
];
const CLASS_LABEL = { observe: 'Perception', present: 'Presence and pointing', act: 'Interaction and navigation', communicate: 'Communication', remember: 'Memory' };
const CATEGORY_LABEL = {
  verified_success: 'Verified success', completed_unverified: 'Completed, unverified', unavailable_capability: 'Unavailable',
  governance_refusal: 'Governance refused', incorrect_tool_selection: 'Wrong tool or arguments', execution_failure: 'Execution failed',
  environmental_failure: 'Environment failed', disabled_capability: 'Switched off', invalid_arguments: 'Invalid arguments',
  cancelled: 'Cancelled', evidence_integrity_failure: 'Not run: evidence not preserved', indeterminate: 'Indeterminate (interrupted)',
};
const CATEGORY_TONE = {
  verified_success: 'text-success', completed_unverified: 'text-muted', unavailable_capability: 'text-warning',
  governance_refusal: 'text-warning', incorrect_tool_selection: 'text-danger', execution_failure: 'text-danger', environmental_failure: 'text-danger',
  disabled_capability: 'text-warning', invalid_arguments: 'text-danger', cancelled: 'text-muted', evidence_integrity_failure: 'text-danger',
  indeterminate: 'text-warning',
};
const STAGE_TONE = {
  verified: 'text-success', completed: 'text-success', completed_unverified: 'text-muted', rejected: 'text-warning',
  failed: 'text-danger', cancelled: 'text-muted',
};
const CONNECTION_LABEL = {
  configured: 'Configured · off', connecting: 'Connecting…', reachable: 'Reachable', ready: 'Ready', executing: 'Executing',
  unavailable: 'Unavailable', rejected: 'Rejected', failed: 'Failed',
};
const CONNECTION_TONE = {
  ready: 'text-success', executing: 'text-success', reachable: 'text-success', connecting: 'text-warning',
  configured: 'text-muted', unavailable: 'text-danger', rejected: 'text-danger', failed: 'text-danger',
};
const EVENTS_KEPT = 300;

function time(value) { const parsed = Date.parse(value || ''); return Number.isNaN(parsed) ? '' : new Date(parsed).toLocaleTimeString(); }
function known(value, fallback = 'unknown') { return value === null || value === undefined || value === '' ? fallback : String(value); }

export default function LiveTestControls() {
  const [inventory, setInventory] = useState(null);
  const [error, setError] = useState('');
  const [events, setEvents] = useState([]);
  const [telemetry, setTelemetry] = useState(null);
  const [pending, setPending] = useState('');
  const [policyDraft, setPolicyDraft] = useState(null);
  const [limitsDraft, setLimitsDraft] = useState(null);
  const [notice, setNotice] = useState('');
  const after = useRef(0);

  async function loadInventory() {
    try { const result = await diagnostics.liveCapabilities(); setInventory(result); setError(''); }
    catch (reason) { setError(`CALI's capabilities are unavailable: ${String(reason)}`); }
  }
  useEffect(() => {
    let active = true, slow, fast;
    async function slowPoll() { if (!active) return; await loadInventory(); if (active) slow = setTimeout(slowPoll, 3000); }
    async function fastPoll() {
      if (!active) return;
      try {
        const [stream, measured] = await Promise.all([diagnostics.liveEvents(after.current), diagnostics.liveTelemetry()]);
        if (!active) return;
        if (stream.latest_seq < after.current) after.current = 0;  // the runtime restarted; its stream starts again
        if (stream.events?.length) {
          after.current = stream.events.at(-1).seq;
          setEvents(current => [...stream.events.slice().reverse(), ...current].slice(0, EVENTS_KEPT));
        }
        setTelemetry(measured);
      } catch { if (active) setTelemetry(null); }
      if (active) fast = setTimeout(fastPoll, 1000);
    }
    void slowPoll(); void fastPoll();
    return () => { active = false; clearTimeout(slow); clearTimeout(fast); };
  }, []);

  const policy = inventory?.governance?.policy;
  useEffect(() => { if (policy && policyDraft === null) setPolicyDraft({ authority: policy.authority, forbidden: (policy.forbidden_regions || []).join('\n') }); }, [policy]);
  useEffect(() => { if (inventory?.settings && limitsDraft === null) setLimitsDraft(inventory.settings); }, [inventory]);

  const groups = useMemo(() => {
    const rows = inventory?.capabilities || [];
    const result = {};
    for (const row of rows.filter(r => r.requestable)) (result[row.class] ||= []).push(row);
    return result;
  }, [inventory]);
  const statusRows = (inventory?.capabilities || []).filter(r => !r.requestable);

  async function toggle(row) {
    setPending(row.id); setNotice('');
    try { await diagnostics.liveSwitch(row.id, !row.switched_on); await loadInventory(); }
    catch (reason) { setError(`Switch failed for ${row.name}: ${String(reason)}`); }
    finally { setPending(''); }
  }
  async function saveGovernance() {
    setPending('governance'); setNotice('');
    try {
      await diagnostics.liveGovernance({ authority: policyDraft.authority,
        forbidden_regions: policyDraft.forbidden.split('\n').map(line => line.trim()).filter(Boolean) });
      await loadInventory(); setNotice('Governance policy saved. Permits issued under the old policy can no longer be used.');
    } catch (reason) { setError(`Governance policy was not saved: ${String(reason)}`); }
    finally { setPending(''); }
  }
  async function saveLimits() {
    setPending('limits'); setNotice('');
    try { await diagnostics.liveSettings({ step_limit: Number(limitsDraft.step_limit), repeat_limit: Number(limitsDraft.repeat_limit), turn_budget_s: Number(limitsDraft.turn_budget_s ?? 300) }); await loadInventory(); setNotice('Loop limits saved.'); }
    catch (reason) { setError(`Loop limits were not saved: ${String(reason)}`); }
    finally { setPending(''); }
  }

  const pointer = telemetry?.pointer || {};
  const browser = telemetry?.environments?.chromium_test || {};
  const voice = telemetry?.voice || {};
  const governance = inventory?.governance || {};

  return <section className="card mb-4 live-test" aria-label="Live test controls">
    <div className="card-header"><div>
      <h2 className="card-title">Live test controls</h2>
      <div className="text-xs text-muted" style={{ marginTop: 4 }}>Switches set what CALI has. Governance sets how far she may go. You instruct her in the chat below; the stream and telemetry show what she actually did.</div>
    </div></div>
    {error && <div role="alert" className="text-danger text-sm mb-2">{error}</div>}
    {notice && <div role="status" className="text-muted text-sm mb-2">{notice}</div>}

    <div className="live-test-grid">
      <div>
        <h3 className="live-test-heading">Governance</h3>
        {governance.permit_authority_ready === false && <div role="alert" className="text-danger text-sm">Governance is not issuing permits: {known(governance.policy_error || governance.error)}</div>}
        {policyDraft && <>
          <label className="text-xs text-muted">Authority tier for this session
            <select className="select" value={policyDraft.authority} onChange={e => setPolicyDraft({ ...policyDraft, authority: e.target.value })}>
              {TIERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
          <label className="text-xs text-muted" style={{ display: 'block', marginTop: 8 }}>Forbidden targets, one per line (e.g. site:bank.example)
            <textarea className="textarea" rows={3} value={policyDraft.forbidden} onChange={e => setPolicyDraft({ ...policyDraft, forbidden: e.target.value })} /></label>
          <button className="btn btn-primary" style={{ marginTop: 8 }} disabled={pending === 'governance'} onClick={() => void saveGovernance()}>Save governance</button>
          <div className="text-xs text-muted" style={{ marginTop: 6 }}>Policy version {known(governance.policy_version)} · permits issued {known(governance.counts?.permitted, 0)}, used {known(governance.counts?.consumed, 0)}, refused {known((governance.counts?.rejected || 0) + (governance.counts?.deferred || 0) + (governance.counts?.replan || 0), 0)}</div>
        </>}
        <h3 className="live-test-heading" style={{ marginTop: 16 }}>Loop limits</h3>
        {limitsDraft && <div className="flex gap-2 items-center" style={{ flexWrap: 'wrap' }}>
          <label className="text-xs text-muted">Steps per instruction <input className="input" type="number" min="1" max="20" value={limitsDraft.step_limit} onChange={e => setLimitsDraft({ ...limitsDraft, step_limit: e.target.value })} style={{ width: 80 }} /></label>
          <label className="text-xs text-muted">Identical repeats <input className="input" type="number" min="1" max="5" value={limitsDraft.repeat_limit} onChange={e => setLimitsDraft({ ...limitsDraft, repeat_limit: e.target.value })} style={{ width: 80 }} /></label>
          <label className="text-xs text-muted">Time per instruction (s) <input className="input" type="number" min="30" max="1800" value={limitsDraft.turn_budget_s ?? 300} onChange={e => setLimitsDraft({ ...limitsDraft, turn_budget_s: e.target.value })} style={{ width: 90 }} /></label>
          <button className="btn btn-ghost" disabled={pending === 'limits'} onClick={() => void saveLimits()}>Save limits</button>
        </div>}
      </div>

      <div>
        <h3 className="live-test-heading">Independent telemetry</h3>
        <dl className="live-test-telemetry">
          <dt>Orb presentation</dt><dd>{pointer.presentation_active === true ? 'Active' : pointer.presentation_active === false ? 'Not reporting' : `Unknown${pointer.error ? `: ${pointer.error}` : ''}`}</dd>
          <dt>Orb centre</dt><dd>{pointer.orb_center ? pointer.orb_center.map(Math.round).join(', ') : 'unknown'}</dd>
          <dt>Pointing at</dt><dd>{pointer.guided_target ? pointer.guided_target.map(Math.round).join(', ') : pointer.authority ? `none (${pointer.authority})` : 'unknown'}</dd>
          <dt>Cursor</dt><dd>{pointer.cursor ? `${pointer.cursor.x}, ${pointer.cursor.y}` : 'unknown'}</dd>
          <dt>Test browser</dt><dd>{browser.open ? <>{known(browser.title)} <span className="text-muted">{known(browser.url)}</span></> : 'Closed'}</dd>
          <dt>Scroll</dt><dd>{browser.scroll ? `${browser.scroll.y} of ${browser.scroll.max}` : 'unknown'}</dd>
          <dt>Voice</dt><dd>{known(voice['client.state'])}{voice['client.muted'] ? ' · mic muted' : ''}{voice['client.voice_paused'] ? ' · voice paused' : ''} · TTS {telemetry?.speech?.loaded ? 'loaded' : 'not loaded yet'}</dd>
          <dt>Last voice stage</dt><dd>{known(voice.server_stage)}</dd>
          <dt>Echo decision</dt><dd>{voice.echo_decision ? `${voice.echo_decision.own_speech ? 'her own voice, ignored' : 'owner input'} (${known(voice.echo_decision.reason)})` : 'unknown'}</dd>
          <dt>Evidence (A.I.M.S.)</dt><dd>{telemetry?.evidence?.available ? `${telemetry.evidence.invocations} invocations · ${telemetry.evidence.pending_preservation} awaiting preservation${telemetry.evidence.last_error ? ` · ${telemetry.evidence.last_error}` : ''}` : known(telemetry?.evidence?.unavailable || telemetry?.evidence?.error)}</dd>
          <dt>Governance</dt><dd>{telemetry?.governance?.unavailable ? `unavailable: ${telemetry.governance.unavailable}` : telemetry?.governance ? `${telemetry.governance.ready ? 'issuing permits' : 'NOT issuing permits'} · ${known(telemetry.governance.authority)} · v${known(telemetry.governance.policy_version)}` : 'unknown'}</dd>
          <dt>SKG learning</dt><dd>{telemetry?.skg?.unavailable ? `unavailable: ${telemetry.skg.unavailable}` : telemetry?.skg ? `${telemetry.skg.principal_ready ? 'recording' : 'not configured'} · scheduler ${telemetry.skg.scheduler_running ? 'running' : 'stopped'}${telemetry.skg.last_error ? ` · ${telemetry.skg.last_error}` : ''}` : 'unknown'}</dd>
          <dt>Research</dt><dd>{telemetry?.research?.unavailable ? `unavailable: ${telemetry.research.unavailable}` : telemetry?.research ? `${known(telemetry.research.endpoints)} sources${telemetry.research.last_outcome ? ` · last: ${CATEGORY_LABEL[telemetry.research.last_outcome.category] || telemetry.research.last_outcome.stage} ${time(telemetry.research.last_outcome.at)}` : ''}` : 'unknown'}</dd>
          <dt>MORB fleet</dt><dd>{telemetry?.morbs ? `${telemetry.morbs.working} working of ${telemetry.morbs.workers?.length || 0}${(telemetry.morbs.workers || []).filter(w => w.state !== 'idle').map(w => ` · ${w.morb_id} ${w.state}${w.task?.stage ? ` (${w.task.stage})` : ''}`).join('')}` : 'unknown'}</dd>
          <dt>VIV</dt><dd>{telemetry?.viv?.unavailable ? `unavailable: ${telemetry.viv.unavailable}` : telemetry?.viv ? `${CONNECTION_LABEL[telemetry.viv.state] || known(telemetry.viv.state)}${telemetry.viv.reason ? ` · ${telemetry.viv.reason}` : ''}` : 'unknown'}</dd>
          <dt>VIV Communications</dt><dd>{telemetry?.viv_communications ? `${telemetry.viv_communications.reachable === true ? 'reachable' : telemetry.viv_communications.reachable === false ? 'unreachable' : 'not in use'} · ${known(telemetry.viv_communications.detail || telemetry.viv_communications.unavailable)}` : 'unknown'}</dd>
          <dt>Desktop perception</dt><dd>{telemetry?.desktop ? (telemetry.desktop.available ? `available${telemetry.desktop.foreground ? ` · last read: ${telemetry.desktop.foreground}` : ''}` : `unavailable: ${known(telemetry.desktop.reason)}`) : 'unknown'}</dd>
        </dl>
      </div>
    </div>

    <h3 className="live-test-heading" style={{ marginTop: 16 }}>Capabilities {inventory?.profile_name ? <span className="text-xs text-muted">(profile in force: {inventory.profile_name})</span> : inventory?.switch_reason ? <span className="text-xs text-warning">({inventory.switch_reason})</span> : null}</h3>
    {Object.entries(groups).map(([kind, rows]) => <div key={kind} className="mb-2">
      <div className="text-xs text-muted" style={{ textTransform: 'uppercase', letterSpacing: 0.5, margin: '8px 0 4px' }}>{CLASS_LABEL[kind] || kind}</div>
      {rows.map(row => <div key={row.id} className="live-test-capability">
        <button type="button" className={`toggle ${row.switched_on ? 'active' : ''}`} role="switch" aria-checked={Boolean(row.switched_on)}
          aria-label={`Turn ${row.name} ${row.switched_on ? 'off' : 'on'}`} disabled={pending === row.id || !row.wired} onClick={() => void toggle(row)} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="text-sm"><strong>{row.name}</strong> <span className="text-xs text-muted">{row.id}</span></div>
          <div className="text-xs text-muted">{row.purpose}</div>
        </div>
        <div className="text-xs" style={{ textAlign: 'right', minWidth: 220 }}>
          <div>{!row.wired ? <span className="text-warning">Not wired</span> : <span className={CONNECTION_TONE[row.connection?.state] || 'text-muted'}>{CONNECTION_LABEL[row.connection?.state] || row.connection?.state || 'unknown'}{row.executing ? ` (${row.executing})` : ''}</span>} · needs <strong>{row.governance?.authority}</strong></div>
          {(row.connection?.reason || row.live?.detail) && <div className="text-muted">{row.connection?.reason || row.live.detail}</div>}
          {row.last_outcome && <div className={CATEGORY_TONE[row.last_outcome.category] || 'text-muted'}>Last: {CATEGORY_LABEL[row.last_outcome.category] || row.last_outcome.stage} {time(row.last_outcome.at)}</div>}
        </div>
      </div>)}
    </div>)}
    {statusRows.length > 0 && <div className="text-xs text-muted" style={{ marginTop: 8 }}>
      {statusRows.map(row => <span key={row.id} style={{ marginRight: 16 }}>{row.name}: {row.live?.reachable === true ? 'reachable' : row.live?.reachable === false ? 'unreachable' : 'unknown'}{row.live?.detail ? ` (${row.live.detail})` : ''}</span>)}
    </div>}

    <h3 className="live-test-heading" style={{ marginTop: 16 }}>Event stream</h3>
    <div className="live-test-events" aria-live="polite">
      {!events.length && <div className="text-muted text-sm">No capability requests yet. Instruct CALI in the chat below.</div>}
      {events.map(event => <div key={event.seq} className="live-test-event">
        <span className="text-muted">{time(event.at)}</span>
        <span>{event.capability}</span>
        <span className={STAGE_TONE[event.stage] || 'text-muted'}>{event.stage.replace('_', ' ')}</span>
        <span className={CATEGORY_TONE[event.category] || 'text-muted'}>{event.category ? CATEGORY_LABEL[event.category] || event.category : ''}</span>
        <span className="text-muted" style={{ overflowWrap: 'anywhere' }}>
          {event.reason || event.summary || event.why || (event.governance?.permit_id ? `permit ${event.governance.permit_id.slice(0, 15)}…` : '')}
          {event.arguments && Object.keys(event.arguments).length ? ` · ${JSON.stringify(event.arguments)}` : ''}
        </span>
      </div>)}
    </div>
  </section>;
}
