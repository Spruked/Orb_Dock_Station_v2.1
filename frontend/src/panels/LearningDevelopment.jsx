import SeedImport from '../components/SeedImport';
import React, { useEffect, useMemo, useState } from 'react';
import { learning } from '../services/api';
import {
  CheckCircle, ChevronDown, ChevronRight, Database, Lightbulb, RefreshCw, Search, Shield, ThumbsDown, ThumbsUp,
} from 'lucide-react';
import PanelStatus from '../components/PanelStatus';

// Everything on this page is read from CALI's SKG through the Orbot runtime. Nothing is computed,
// assumed or filled in here: a missing value is shown as unavailable, never guessed.

function value(item, fallback = 'Unavailable') {
  return item === null || item === undefined ? fallback : String(item);
}

function when(iso) {
  if (!iso) return 'Time unavailable';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? String(iso) : date.toLocaleString();
}

const STATUS_STYLE = {
  established: 'badge-healthy',
  provisional: 'badge-degraded',
  dormant: 'badge-degraded',
  superseded: '',
  rejected: '',
  retired: '',
  expired: '',
};

const STATUS_HELP = {
  established: 'Holds: you stated or confirmed it, or independent evidence from separate exchanges across sessions supports it.',
  provisional: 'Being learned: not yet enough independent evidence. CALI may use it tentatively.',
  dormant: 'Established earlier but not seen for a long time.',
  superseded: 'Replaced by a newer statement of the same kind.',
  rejected: 'You rejected it. CALI no longer uses it.',
  retired: 'No remaining evidence supports it.',
  expired: 'A temporary instruction whose time or session has ended.',
};

const SUBJECTS = [
  { id: 'owner', label: 'About you', help: 'What CALI has come to understand about working with you.' },
  { id: 'cali', label: 'About CALI', help: 'What CALI has developed in herself, within her inculcation. Her own claims never establish anything about her without a demonstration.' },
];

const STAGE_HELP = {
  acquired: 'Evidence for it was recorded.',
  consolidated: 'It reached established status.',
  retrieved: 'It was retrieved as context for a turn.',
  delivered: 'It was placed in an actual model request.',
  applied: 'A deterministic check showed a delivered reply followed it.',
  outcome_established: 'An observed consequence was recorded.',
  refined: 'It was later reinforced, corrected, superseded, rejected or faded.',
};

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
          <div className="text-xs text-muted" style={{ marginTop: 5 }}>{when(event.timestamp)}</div>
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
        {event.status && <div>Status: {event.status}{event.attempts !== undefined ? ` · attempts ${event.attempts}` : ''}</div>}
        {event.error && <div className="text-warning">Error: {event.error}</div>}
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

function Trace({ itemId }) {
  const [trace, setTrace] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    learning.trace(itemId).then(result => { if (active) setTrace(result); }).catch(reason => { if (active) setError(String(reason)); });
    return () => { active = false; };
  }, [itemId]);
  if (error) return <p role="alert" className="text-warning text-xs">{error}</p>;
  if (!trace) return <p className="text-xs text-muted">Loading the seven stages…</p>;
  return <ol className="flex flex-col gap-2" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
    {trace.stages.map(stage => <li key={stage.stage} className="flex gap-3 text-xs" style={{ alignItems: 'flex-start' }}>
      <span className={`badge ${stage.reached ? 'badge-healthy' : ''}`} style={{ minWidth: 26, textAlign: 'center' }}>{stage.stage}</span>
      <div style={{ flex: 1 }}>
        <div><strong>{stage.name.replace('_', ' ')}</strong> · {stage.reached ? 'reached' : 'not reached'}</div>
        <div className="text-muted">{STAGE_HELP[stage.name] || ''}</div>
        {stage.name === 'acquired' && <div className="text-muted">Evidence records: {value(stage.evidence, 0)}</div>}
        {stage.name === 'consolidated' && <div className="text-muted">Status {value(stage.status)} · {value(stage.basis, '')}</div>}
        {stage.name === 'retrieved' && <div className="text-muted">Receipts: {value(stage.receipts, 0)}</div>}
        {stage.name === 'delivered' && <div className="text-muted">Deliveries: {value(stage.deliveries, 0)}</div>}
        {stage.name === 'applied' && <div className="text-muted">
          Checked consistent {value(stage.consistent, 0)} · inconsistent {value(stage.inconsistent, 0)}
          {stage.interpreted_consistency && <> · interpreted (does not establish): consistent {stage.interpreted_consistency.consistent}, inconsistent {stage.interpreted_consistency.inconsistent}</>}
        </div>}
        {stage.name === 'outcome_established' && <div className="text-muted">
          Observed positive {value(stage.positive, 0)} · negative {value(stage.negative, 0)}
          {stage.inferred && <> · interpreted (does not establish): positive {stage.inferred.positive}, negative {stage.inferred.negative}</>}
        </div>}
        {stage.name === 'refined' && stage.history?.length > 0 && <div className="text-muted">
          {stage.history.map((entry, index) => <div key={index}>{entry.status} — {entry.basis}</div>)}
        </div>}
      </div>
    </li>)}
  </ol>;
}

function LearnedItem({ item, onDecided }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const closed = ['rejected', 'retired', 'superseded', 'expired'].includes(item.status);

  async function decide(kind) {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = kind === 'confirm' ? await learning.confirm(item.item_id, note) : await learning.reject(item.item_id, note);
      setMessage(`${kind === 'confirm' ? 'Confirmed' : 'Rejected'} — now ${result.status}.`);
      setNote('');
      await onDecided();
    } catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  }

  const scope = item.durability === 'temporary' ? `Temporary${item.session_id ? ` · session ${item.session_id}` : ''}`
    : item.durability === 'situational' ? `Situational · ${value(item.condition, 'condition unavailable')}` : 'Enduring';

  return <div className="card" style={{ padding: 14 }}>
    <div className="flex justify-between gap-3" style={{ alignItems: 'flex-start' }}>
      <div style={{ flex: 1 }}>
        <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
          <span className={`badge ${STATUS_STYLE[item.status] || ''}`} title={STATUS_HELP[item.status] || ''}>{item.status}</span>
          <span className="badge">{item.category.replace('_', ' ')}</span>
          <span className="text-xs text-muted">{scope}</span>
        </div>
        <div className="text-sm" style={{ marginTop: 8 }}><strong>{item.key.replaceAll('_', ' ')}</strong>: {item.value}</div>
        <div className="text-xs text-muted" style={{ marginTop: 4 }}>{item.basis}</div>
      </div>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(current => !current)}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Details
      </button>
    </div>
    {open && <div style={{ borderTop: '1px solid var(--color-border-subtle)', marginTop: 12, paddingTop: 12 }}>
      <div className="text-xs" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
        <div><div className="text-muted">Best verification</div><div>{value(item.verification)}</div></div>
        <div><div className="text-muted">Independent support</div><div>{value(item.independent_support, 0)} in {value(item.sessions, 0)} session(s)</div></div>
        <div><div className="text-muted">Opposing</div><div>{value(item.opposing, 0)}</div></div>
        {item.subject === 'cali' && <div><div className="text-muted">Demonstrated</div><div>{item.demonstrated ? 'Yes — outside evidence' : 'No — claims or interpretations only'}</div></div>}
        <div><div className="text-muted">Followed (checked)</div><div>{value(item.applications?.consistent, 0)} of {value((item.applications?.consistent || 0) + (item.applications?.inconsistent || 0), 0)}</div></div>
        <div><div className="text-muted">Followed (interpreted)</div><div>{value(item.applications?.inferred_consistent, 0)} of {value((item.applications?.inferred_consistent || 0) + (item.applications?.inferred_inconsistent || 0), 0)}</div></div>
        <div><div className="text-muted">Outcomes (observed)</div><div>+{value(item.outcomes?.positive, 0)} / −{value(item.outcomes?.negative, 0)}</div></div>
        <div><div className="text-muted">Outcomes (interpreted)</div><div>+{value(item.outcomes?.inferred_positive, 0)} / −{value(item.outcomes?.inferred_negative, 0)}</div></div>
        <div><div className="text-muted">First seen</div><div>{when(item.first_seen)}</div></div>
        <div><div className="text-muted">Last seen</div><div>{when(item.last_seen)}</div></div>
      </div>
      <div className="card-title" style={{ marginTop: 16, marginBottom: 8, fontSize: 13 }}>From evidence to behavior</div>
      <Trace itemId={item.item_id} />
      {!closed && <div style={{ marginTop: 16 }}>
        <div className="card-title" style={{ marginBottom: 8, fontSize: 13 }}>Your decision</div>
        <p className="text-xs text-muted" style={{ marginBottom: 8 }}>Confirming establishes it as your word; rejecting stops CALI from using it. Both are kept as evidence and can be changed later.</p>
        <div className="flex gap-2 items-center" style={{ flexWrap: 'wrap' }}>
          <input className="input" style={{ flex: 1, minWidth: 220 }} maxLength={500} placeholder="Optional note" value={note} onChange={event => setNote(event.target.value)} />
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void decide('confirm')}><ThumbsUp size={14} /> Confirm</button>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void decide('reject')}><ThumbsDown size={14} /> Reject</button>
        </div>
      </div>}
      {closed && item.status === 'rejected' && <div style={{ marginTop: 16 }}>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void decide('confirm')}><ThumbsUp size={14} /> Restore by confirming</button>
      </div>}
      {message && <p className="text-success text-xs" style={{ marginTop: 8 }}>{message}</p>}
      {error && <p role="alert" className="text-warning text-xs" style={{ marginTop: 8 }}>{error}</p>}
    </div>}
  </div>;
}

function LearnedItems({ refreshKey }) {
  const [subject, setSubject] = useState('owner');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const pageSize = 20;

  async function load(nextPage = page) {
    setLoading(true); setError('');
    try {
      const params = { subject, page: nextPage, page_size: pageSize };
      if (status) params.status = status;
      setData(await learning.development(params)); setPage(nextPage);
    } catch (reason) { setError(String(reason)); }
    finally { setLoading(false); }
  }

  useEffect(() => { void load(1); }, [subject, status, refreshKey]);

  const totalPages = Math.max(1, Math.ceil((data?.total || 0) / pageSize));
  const current = SUBJECTS.find(entry => entry.id === subject);

  return <div className="card">
    <div className="flex justify-between items-center gap-3" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
      <div className="card-title">What CALI has learned</div>
      <div className="flex gap-2">{SUBJECTS.map(entry => <button key={entry.id} type="button" className={`btn ${subject === entry.id ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setSubject(entry.id)}>{entry.label}</button>)}</div>
    </div>
    <p className="text-xs text-muted" style={{ marginBottom: 12 }}>{current.help}</p>
    <div className="flex gap-2 items-center" style={{ flexWrap: 'wrap', marginBottom: 12 }}>
      <select className="input" value={status} onChange={event => setStatus(event.target.value)}>
        <option value="">All statuses</option>
        {Object.keys(STATUS_HELP).map(item => <option key={item} value={item}>{item}</option>)}
      </select>
      <span className="text-xs text-muted">{status ? STATUS_HELP[status] : 'Established items guide every turn; provisional ones are still being learned.'}</span>
    </div>
    {error && <p role="alert" className="text-warning text-sm">{error}</p>}
    {loading && !data && <p className="text-secondary text-sm">Loading…</p>}
    {data && data.configured === false && <p className="text-secondary text-sm">Learning is not ready yet. Approve CALI's identity above to begin.</p>}
    <div className="flex flex-col gap-2">
      {data?.items?.length ? data.items.map(item => <LearnedItem key={item.item_id} item={item} onDecided={() => load(page)} />)
        : data && data.configured !== false && <div className="text-secondary text-sm">Nothing {status ? `${status} ` : ''}learned {subject === 'owner' ? 'about you' : 'by CALI about herself'} yet.</div>}
    </div>
    <div className="flex justify-between items-center text-xs text-muted" style={{ marginTop: 14 }}>
      <span>{value(data?.total, 0)} item(s)</span>
      <div className="flex gap-2"><button className="btn btn-ghost" disabled={page <= 1 || loading} onClick={() => void load(page - 1)}>Previous</button><span>Page {page} of {totalPages}</span><button className="btn btn-ghost" disabled={page >= totalPages || loading} onClick={() => void load(page + 1)}>Next</button></div>
    </div>
  </div>;
}

function Reflections({ refreshKey }) {
  const [agenda, setAgenda] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    learning.reflections(20).then(result => { if (active) setAgenda(result.agenda || []); }).catch(reason => { if (active) setError(String(reason)); });
    return () => { active = false; };
  }, [refreshKey]);
  return <div className="card">
    <div className="card-title mb-2"><Lightbulb size={16} /> CALI's open reflections</div>
    <p className="text-xs text-muted" style={{ marginBottom: 12 }}>Contradictions, competing values, knowledge gaps, recurring difficulties and learning she has not been following. She sees these each turn and may raise them with you. They prompt thought only; they carry no authority to act.</p>
    {error && <p role="alert" className="text-warning text-sm">{error}</p>}
    {agenda && !agenda.length && <div className="text-secondary text-sm">No open reflections.</div>}
    <div className="flex flex-col gap-2">
      {(agenda || []).map(item => <div key={item.reflection_id} className="flex justify-between gap-3 text-sm" style={{ borderTop: '1px solid var(--color-border-subtle)', paddingTop: 9 }}>
        <div>
          <div className="flex items-center gap-2"><span className="badge">{item.kind.replaceAll('_', ' ')}</span><span className="text-xs text-muted">{item.target}</span></div>
          <div style={{ marginTop: 4 }}>{item.reason}</div>
          <div className="text-xs text-muted">Suggested attention: {item.suggested_action} · opened {when(item.opened_at)}</div>
        </div>
        <span className="text-xs text-muted" style={{ whiteSpace: 'nowrap' }}>priority {Math.round(item.priority)}</span>
      </div>)}
    </div>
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
  const [refreshKey, setRefreshKey] = useState(0);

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

  function refreshAll() { setRefreshKey(current => current + 1); void load(1); }

  async function approveIdentity(event) {
    event.preventDefault();
    setSetupMessage(''); setError('');
    try {
      const result = await learning.ownerSetup();
      const approved = result.approved;
      setSetupMessage(approved ? `Approved CALI's identity file version ${value(approved.version)} (SHA-256 ${String(approved.sha256 || '').slice(0, 12)}…). Learning is ${result.learning?.configured ? 'ready' : 'not ready'}.` : 'Learning readiness checked.');
      refreshAll();
    } catch (reason) { setError(String(reason)); }
  }

  async function runMaintenance() {
    setError('');
    try { await learning.maintenance(true); refreshAll(); }
    catch (reason) { setError(String(reason)); }
  }

  const stats = status?.stats || {};
  const ready = status?.principals_ready || {};
  const identity = stats.identity?.approved;
  const development = stats.development || {};
  const totalPages = Math.max(1, Math.ceil((events?.total || 0) / pageSize));
  const cache = status?.active_session?.cache;
  const eventKinds = useMemo(() => [...new Set((events?.events || []).map(event => event.event_type || event.kind).filter(Boolean))], [events]);
  const count = (subject, bucket) => value(development?.[subject]?.[bucket], 0);
  const learningReady = status?.learning_configured === true;

  return <div className="p-6" style={{ maxWidth: 1100 }}>
    <div className="flex justify-between gap-4" style={{ alignItems: 'flex-start' }}>
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 600, marginBottom: 4 }}>Learning & Development</h1>
        <p className="text-secondary" style={{ marginBottom: 24 }}>What CALI is learning about you and developing in herself, how each piece of it reaches her replies, and what she is reflecting on. Read from her canonical SKG; preserved through A.I.M.S.</p>
      </div>
      <button className="btn btn-ghost" type="button" onClick={refreshAll} disabled={loading}><RefreshCw size={14} /> Refresh</button>
    </div>
    <PanelStatus hasData={Boolean(status)} loading={loading} error={error}>{null}</PanelStatus>

    <div className="flex flex-col gap-4">
      <div className="card">
        <div className="card-title" style={{ marginBottom: 12 }}><Database size={16} /> Actual integration status</div>
        <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
          <span className={`badge ${status?.skg_connected ? 'badge-healthy' : 'badge-degraded'}`}>SKG {status?.skg_connected ? 'connected' : 'unavailable'}</span>
          <span className={`badge ${status?.identity_approved ? 'badge-healthy' : 'badge-degraded'}`}>Identity {status?.identity_approved ? `approved v${value(identity?.version)}` : 'not approved'}</span>
          <span className={`badge ${status?.runtime_authority_established ? 'badge-healthy' : 'badge-degraded'}`}>Runtime authority {status?.runtime_authority_established ? 'established' : 'not established'}</span>
          <span className={`badge ${learningReady ? 'badge-healthy' : 'badge-degraded'}`}>Learning {learningReady ? 'ready' : 'not ready'}</span>
          <span className={`badge ${status?.aims?.persistent ? 'badge-healthy' : 'badge-degraded'}`}>A.I.M.S. {status?.aims?.persistent ? 'persistent' : 'unavailable'}</span>
          <span className={`badge ${status?.maintenance?.running ? 'badge-healthy' : 'badge-degraded'}`}>Maintenance {status?.maintenance?.running ? 'running' : 'not running'}</span>
          <span className={`badge ${status?.supplemental_worker_running ? 'badge-healthy' : 'badge-degraded'}`}>Interpreter {status?.supplemental_worker_running ? 'running' : 'not running'}</span>
        </div>
        {status?.configuration_error && <p role="alert" className="text-warning text-sm" style={{ marginTop: 10 }}>{status.configuration_error}</p>}
        <div className="flex flex-col gap-2" style={{ marginTop: 16 }}>
          {[
            ['CALI cognition', 'standing context and topic retrieval before every reply · deterministic checks after it', ready.cali_cognition ? 'ready' : 'not ready'],
            ['Interpreter', 'reads each exchange afterwards; every proposal must quote it; results stay inferred', ready.cali_interpreter ? 'ready' : 'not ready'],
            ['Owner controls', 'your confirmations and rejections, recorded as verified evidence', ready.cali_owner_controls ? 'ready' : 'not ready'],
            ['VIV Communications', 'correspondence only, recorded as reported; never owner learning', ready.viv_comms_email ? 'ready' : 'not ready'],
            ['A.I.M.S. HostMemory', 'short-term cache · session review · durable preservation', status?.aims?.persistent ? 'persistent' : 'unavailable'],
          ].map(([name, implementation, availability]) => <div key={name} className="flex justify-between gap-3 text-sm" style={{ borderTop: '1px solid var(--color-border-subtle)', paddingTop: 9 }}><div><div>{name}</div><div className="text-xs text-muted">{implementation}</div></div><span className="text-xs text-accent" style={{ whiteSpace: 'nowrap' }}>{availability}</span></div>)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12, marginTop: 16 }}>
          <div><div className="text-xs text-muted">Established about you</div><div className="text-lg">{count('owner', 'established')}</div></div>
          <div><div className="text-xs text-muted">Being learned about you</div><div className="text-lg">{count('owner', 'provisional')}</div></div>
          <div><div className="text-xs text-muted">Established in CALI</div><div className="text-lg">{count('cali', 'established')}</div></div>
          <div><div className="text-xs text-muted">Developing in CALI</div><div className="text-lg">{count('cali', 'provisional')}</div></div>
          <div><div className="text-xs text-muted">Evidence</div><div className="text-lg">{value(stats.evidence, 0)}</div></div>
          <div><div className="text-xs text-muted">Open contradictions</div><div className="text-lg">{value(stats.open_contradictions, 0)}</div></div>
          <div><div className="text-xs text-muted">Open reflections</div><div className="text-lg">{value(stats.open_reflections, 0)}</div></div>
          <div><div className="text-xs text-muted">Context retrievals</div><div className="text-lg">{value(stats.retrievals, 0)}</div></div>
        </div>
      </div>

      {status && (!status.identity_approved || !learningReady) && <div className="card" style={{ borderColor: 'var(--color-warning)' }}>
        <div className="card-title mb-2"><Shield size={16} /> Approve CALI's identity</div>
        <p className="text-secondary text-sm">CALI learns only after you approve her inculcation file as it stands. There is no passphrase: the Orbot runtime records your approval with its own runtime key, which the Dock never sees. If the file changes later, approve the new version here.</p>
        <form onSubmit={approveIdentity} className="flex gap-2" style={{ flexWrap: 'wrap', marginTop: 12 }}>
          <button className="btn btn-primary" type="submit">Approve identity and start learning</button>
        </form>
      </div>}
      {setupMessage && <p className="text-success text-sm">{setupMessage}</p>}

      <LearnedItems refreshKey={refreshKey} />

      <Reflections refreshKey={refreshKey} />

      <div className="card">
        <div className="flex justify-between items-center gap-3" style={{ marginBottom: 12 }}>
          <div className="card-title">Learning events</div>
          <div className="flex gap-2"><button className={`btn ${view === 'recent' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setView('recent')}>Recent</button><button className={`btn ${view === 'all' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setView('all')}>All</button></div>
        </div>
        <div className="flex gap-2" style={{ flexWrap: 'wrap', marginBottom: 12 }}>
          <div className="flex items-center gap-2" style={{ flex: 1, minWidth: 220 }}><Search size={15} /><input className="input" placeholder="Search learning events" value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void load(1); }} /></div>
          <select className="input" value={kind} onChange={event => { setKind(event.target.value); void load(1); }}><option value="">All event types</option>{eventKinds.map(item => <option key={item} value={item}>{item}</option>)}</select>
          <select className="input" value={verification} onChange={event => { setVerification(event.target.value); void load(1); }}><option value="">All verification states</option>{['verified', 'observed', 'reported', 'inferred', 'unverified'].map(item => <option key={item} value={item}>{item}</option>)}</select>
          <button className="btn btn-ghost" onClick={() => void load(1)}>Search</button>
        </div>
        <div className="flex flex-col gap-2">{events?.events?.length ? events.events.map(event => <EventRow key={event.event_id} event={event} />) : <div className="text-secondary">No persistent learning events match the current filters.</div>}</div>
        <div className="flex justify-between items-center text-xs text-muted" style={{ marginTop: 14 }}><span>{value(events?.total, 0)} persistent events</span><div className="flex gap-2"><button className="btn btn-ghost" disabled={page <= 1} onClick={() => void load(page - 1)}>Previous</button><span>Page {page} of {totalPages}</span><button className="btn btn-ghost" disabled={page >= totalPages} onClick={() => void load(page + 1)}>Next</button></div></div>
      </div>

      <SeedImport />

      <div className="card">
        <div className="card-title" style={{ marginBottom: 12 }}>Retention and cognition application</div>
        <div className="text-sm" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
          <div><div className="text-xs text-muted">Long-term SKG evidence</div><div>{value(stats.evidence, 0)}</div></div>
          <div><div className="text-xs text-muted">A.I.M.S. preserved entries</div><div>{value(status?.aims?.host_atoms, 0)}</div></div>
          <div><div className="text-xs text-muted">Short-term low cache</div><div>{cache?.low ? `${cache.low.count}/${cache.low.capacity}` : 'No active session'}</div></div>
          <div><div className="text-xs text-muted">Pending preservation</div><div>{value(stats.preservation_pending, 0)}</div></div>
        </div>
        <p className="text-xs text-muted" style={{ marginTop: 12 }}>Evidence is append-only in CALI's SKG. A.I.M.S. preserves evidence and recovery material without becoming the knowledge authority. Derived projections are rebuilt from evidence, never edited in place.</p>
        <button className="btn btn-ghost" style={{ marginTop: 10 }} onClick={() => void runMaintenance()}><CheckCircle size={14} /> Run bounded maintenance check</button>
      </div>
    </div>
  </div>;
}
