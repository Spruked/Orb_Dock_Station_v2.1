import React, { useEffect, useMemo, useState } from 'react';
import { learning } from '../services/api';
import { CheckCircle, ChevronDown, ChevronRight, Database, RefreshCw, Search, Shield } from 'lucide-react';
import PanelStatus from '../components/PanelStatus';

function value(value, fallback = 'Unavailable') {
  return value === null || value === undefined ? fallback : String(value);
}

function EventRow({ event }) {
  const [open, setOpen] = useState(false);
  return <div className="card" style={{ padding: 0 }}>
    <button type="button" onClick={() => setOpen(current => !current)} style={{ width: '100%', border: 0, background: 'transparent', color: 'inherit', padding: 14, textAlign: 'left', cursor: 'pointer' }}>
      <div className="flex items-center gap-3">
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        <div style={{ flex: 1 }}>
          <div className="flex items-center gap-2">
            <span className="badge">{event.event_type || event.kind || 'event'}</span>
            <span className="text-sm">{event.source || 'unknown source'}</span>
          </div>
          <div className="text-xs text-muted" style={{ marginTop: 5 }}>{event.timestamp || 'Timestamp unavailable'}</div>
        </div>
        <span className="text-xs text-accent">{event.verification || 'unverified'}</span>
      </div>
    </button>
    {open && <div style={{ borderTop: '1px solid var(--color-border-subtle)', padding: 14 }}>
      <div className="text-sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{event.content || 'No content recorded.'}</div>
      <div className="flex flex-col gap-1 text-xs text-muted" style={{ marginTop: 12 }}>
        <div>Event ID: {value(event.event_id)}</div>
        <div>Retention: {value(event.retention)}</div>
        <div>Session: {value(event.session_id, 'Not session-scoped')}</div>
        {event.evidence_ref && <div>Evidence reference: {event.evidence_ref}</div>}
        {event.retracted_by && <div className="text-warning">Superseded by: {event.retracted_by}</div>}
        {event.related_knowledge?.length > 0 && <div>Related knowledge: {event.related_knowledge.join(', ')}</div>}
        {event.metadata && Object.keys(event.metadata).length > 0 && <details style={{ marginTop: 6 }}><summary>Classification and provenance</summary><pre style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{JSON.stringify(event.metadata, null, 2)}</pre></details>}
        {event.resolution && <div>Resolution: {event.resolution}</div>}
        {event.applied !== undefined && <div>Applied during cognition: {event.applied ? 'Yes' : 'No'} · Results: {value(event.result_count, 0)}</div>}
        {event.provider_included !== undefined && <div>Included in provider request: {event.provider_included ? 'Yes' : 'No'} · Application: {value(event.application_state, 'Not established')}</div>}
        {event.duration_ms !== undefined && <div>Supplemental interpretation latency: {value(event.duration_ms, 'Not recorded')} ms</div>}
      </div>
    </div>}
  </div>;
}

export default function LearningDevelopment() {
  const [status, setStatus] = useState(null);
  const [events, setEvents] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState('recent');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [verification, setVerification] = useState('');
  const [page, setPage] = useState(1);
  const [setupMessage, setSetupMessage] = useState('');

  const pageSize = view === 'recent' ? 10 : 25;

  async function load(nextPage = page) {
    setLoading(true); setError('');
    try {
      const [nextStatus, nextEvents] = await Promise.all([
        learning.status(),
        learning.events({ search, kind, verification, page: nextPage, page_size: pageSize }),
      ]);
      setStatus(nextStatus); setEvents(nextEvents); setPage(nextPage);
    } catch (reason) { setError(String(reason)); }
    finally { setLoading(false); }
  }

  useEffect(() => { void load(1); }, [view]);

  async function setupOwner(event) {
    event.preventDefault();
    setSetupMessage(''); setError('');
    try {
      const result = await learning.ownerSetup();
      setSetupMessage(`Owner-authorized SKG setup completed. Principals: ${(result.principal_ids || []).join(', ')}`);
      await load(1);
    } catch (reason) { setError(String(reason)); }
  }

  async function runMaintenance() {
    setError('');
    try { await learning.maintenance(true); await load(1); }
    catch (reason) { setError(String(reason)); }
  }

  const stats = status?.stats || {};
  const principal = status?.cali_cognition_principal;
  const ownerPrincipal = status?.owner_controls_principal;
  const totalPages = Math.max(1, Math.ceil((events?.total || 0) / pageSize));
  const cache = status?.active_session?.cache;
  const eventKinds = useMemo(() => [...new Set((events?.events || []).map(event => event.event_type || event.kind).filter(Boolean))], [events]);

  return <div className="p-6" style={{ maxWidth: 1100 }}>
    <div className="flex justify-between items-start gap-4">
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 600, marginBottom: 4 }}>Learning & Development</h1>
        <p className="text-secondary mb-6">CALI's developing knowledge and behavioral context, backed by the canonical SKG and preserved through A.I.M.S.</p>
      </div>
      <button className="btn btn-ghost" type="button" onClick={() => void load(1)} disabled={loading}><RefreshCw size={14} /> Refresh</button>
    </div>
    <PanelStatus hasData={Boolean(status)} loading={loading} error={error}>{null}</PanelStatus>

    <div className="flex flex-col gap-4">
      <div className="card">
        <div className="card-title mb-3"><Database size={16} /> Actual integration status</div>
        <div className="flex flex-wrap gap-2">
          <span className={`badge ${status?.skg_connected ? 'badge-success' : 'badge-warning'}`}>SKG {status?.skg_connected ? 'connected' : 'unavailable'}</span>
          <span className={`badge ${status?.aims?.persistent ? 'badge-success' : 'badge-warning'}`}>A.I.M.S. {status?.aims?.persistent ? 'persistent' : 'unavailable'}</span>
          <span className={`badge ${principal?.token_ready ? 'badge-success' : 'badge-warning'}`}>CALI principal {principal?.token_ready ? 'ready' : 'owner setup required'}</span>
          <span className={`badge ${ownerPrincipal?.token_ready ? 'badge-success' : 'badge-warning'}`}>Owner controls {ownerPrincipal?.token_ready ? 'ready' : 'not registered'}</span>
          <span className={`badge ${status?.maintenance?.running ? 'badge-success' : 'badge-warning'}`}>Maintenance {status?.maintenance?.running ? 'running' : 'not running'}</span>
        </div>
        <div className="flex flex-col gap-2" style={{ marginTop: 16 }}>
          {[
            ['CALI SKG', 'ingest · context_for · observe_behavior · correct · record_outcome · maintenance/recovery', status?.skg_connected ? 'implemented and connected' : 'unavailable'],
            ['A.I.M.S. HostMemory', 'short-term cache · session review · selective pruning · durable preservation', status?.aims?.persistent ? 'implemented and persistent' : 'unavailable'],
            ['Cognitive runtime', 'retrieved context inclusion · retrieval receipts · application evaluation', stats.retrievals > 0 ? 'wired; receipts recorded' : 'wired; no receipt recorded yet'],
            ['VIV Communications', 'original correspondence references · scoped viv_comms_email principal', status?.viv_comms_email_principal?.registered ? (status.viv_comms_email_principal.token_ready ? 'registered and ready' : 'registered; authorization pending') : 'principal not registered'],
          ].map(([name, implementation, availability]) => <div key={name} className="flex justify-between gap-3 text-sm" style={{ borderTop: '1px solid var(--color-border-subtle)', paddingTop: 9 }}><div><div>{name}</div><div className="text-xs text-muted">{implementation}</div></div><span className="text-xs text-accent" style={{ whiteSpace: 'nowrap' }}>{availability}</span></div>)}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3" style={{ marginTop: 16 }}>
          <div><div className="text-xs text-muted">Evidence</div><div className="text-lg">{value(stats.evidence, 0)}</div></div>
          <div><div className="text-xs text-muted">Active knowledge nodes</div><div className="text-lg">{value(stats.nodes_active, 0)}</div></div>
          <div><div className="text-xs text-muted">Open contradictions</div><div className="text-lg">{value(stats.open_contradictions, 0)}</div></div>
          <div><div className="text-xs text-muted">Retrievals applied</div><div className="text-lg">{value(stats.retrievals, 0)}</div></div>
        </div>
      </div>

      {principal?.token_ready !== true && <div className="card" style={{ borderColor: 'var(--color-warning)' }}>
        <div className="card-title mb-2"><Shield size={16} /> Owner-authorized enrollment</div>
        <p className="text-secondary text-sm">CALI learning remains inactive until the existing owner approves enrollment. Set the existing <code>ORBOT_CALI_OWNER_PASSPHRASE</code> through the secure ORBOT runtime environment, then use this control. Dock never receives or stores the passphrase.</p>
        <form onSubmit={setupOwner} className="flex flex-wrap gap-2" style={{ marginTop: 12 }}>
          <button className="btn btn-primary" type="submit">Run owner-authorized setup</button>
        </form>
        {setupMessage && <p className="text-success text-sm" style={{ marginTop: 10 }}>{setupMessage}</p>}
      </div>}

      <div className="card">
        <div className="flex justify-between items-center gap-3 mb-3">
          <div className="card-title">Learning events</div>
          <div className="flex gap-2"><button className={`btn ${view === 'recent' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setView('recent')}>Recent</button><button className={`btn ${view === 'all' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setView('all')}>All</button></div>
        </div>
        <div className="flex flex-wrap gap-2" style={{ marginBottom: 12 }}>
          <div className="flex items-center gap-2" style={{ flex: 1, minWidth: 220 }}><Search size={15} /><input className="input" placeholder="Search learning events" value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void load(1); }} /></div>
          <select className="input" value={kind} onChange={event => { setKind(event.target.value); void load(1); }}><option value="">All event types</option>{eventKinds.map(item => <option key={item} value={item}>{item}</option>)}</select>
          <select className="input" value={verification} onChange={event => { setVerification(event.target.value); void load(1); }}><option value="">All verification states</option>{['verified', 'observed', 'reported', 'inferred', 'unverified'].map(item => <option key={item} value={item}>{item}</option>)}</select>
          <button className="btn btn-ghost" onClick={() => void load(1)}>Search</button>
        </div>
        <div className="flex flex-col gap-2">{events?.events?.length ? events.events.map(event => <EventRow key={event.event_id} event={event} />) : <div className="text-secondary">No persistent learning events match the current filters.</div>}</div>
        <div className="flex justify-between items-center text-xs text-muted" style={{ marginTop: 14 }}><span>{value(events?.total, 0)} persistent events</span><div className="flex gap-2"><button className="btn btn-ghost" disabled={page <= 1} onClick={() => void load(page - 1)}>Previous</button><span>Page {page} of {totalPages}</span><button className="btn btn-ghost" disabled={page >= totalPages} onClick={() => void load(page + 1)}>Next</button></div></div>
      </div>

      <div className="card">
        <div className="card-title mb-3">Retention and cognition application</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <div><div className="text-xs text-muted">Long-term SKG evidence</div><div>{value(stats.evidence, 0)}</div></div>
          <div><div className="text-xs text-muted">A.I.M.S. preserved entries</div><div>{value(status?.aims?.host_atoms, 0)}</div></div>
          <div><div className="text-xs text-muted">Short-term low cache</div><div>{cache?.low ? `${cache.low.count}/${cache.low.capacity}` : 'No active session'}</div></div>
          <div><div className="text-xs text-muted">Pending preservation</div><div>{value(stats.preservation_pending, 0)}</div></div>
        </div>
        <p className="text-xs text-muted" style={{ marginTop: 12 }}>Evidence is append-only in CALI's SKG. A.I.M.S. preserves evidence and recovery material without becoming the knowledge authority. Derived projections may be pruned and rebuilt selectively.</p>
        <button className="btn btn-ghost" style={{ marginTop: 10 }} onClick={() => void runMaintenance()}><CheckCircle size={14} /> Run bounded maintenance check</button>
      </div>
    </div>
  </div>;
}

