import React, { useState, useEffect } from 'react';
import { statistics } from '../services/api';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';

// Measured statistics only: what CALI's runtimes observed. A value with no measurement shows as unknown.
const WINDOWS = [[1, 'Last 24 hours'], [7, 'Last 7 days'], [30, 'Last 30 days'], [0, 'Everything recorded']];
const LATENCY_LABEL = { recognition_ms: 'Speech recognition', language_ms: 'Language model', tts_generation_ms: 'Speech synthesis', turn_total_ms: 'Whole turn' };
const CATEGORY_LABEL = {
  verified_success: 'Verified success', completed_unverified: 'Completed, unverified', governance_refusal: 'Governance refused',
  disabled_capability: 'Switched off', unavailable_capability: 'Unavailable', invalid_arguments: 'Invalid arguments',
  incorrect_tool_selection: 'Wrong tool or arguments', execution_failure: 'Execution failed', environmental_failure: 'Environment failed',
  cancelled: 'Cancelled', evidence_integrity_failure: 'Not run: evidence not preserved', indeterminate: 'Indeterminate',
};

function known(value, unit = '') { return value === null || value === undefined ? 'unknown' : `${value}${unit}`; }
function since(value) { return value ? new Date(value * 1000).toLocaleString() : 'no samples yet'; }

export default function Statistics() {
  const [stats, setStats] = useState(null);
  const [tab, setTab] = useState('overview');
  const [days, setDays] = useState(7);
  const [error, setError] = useState('');

  useEffect(() => { void load(); const timer = setInterval(() => void load(), 15000); return () => clearInterval(timer); }, [days]);

  async function load() {
    try { setStats(await statistics.measured(days || undefined)); setError(''); }
    catch (reason) { setError(String(reason)); }
  }

  if (error && !stats) return <div className="p-6"><div className="card" role="alert"><strong>Statistics unavailable</strong><div className="text-secondary text-sm mt-1">{error}</div><button className="btn btn-ghost mt-2" onClick={() => void load()}>Retry</button></div></div>;
  if (!stats) return <div className="p-6 text-secondary">Measuring…</div>;

  const caps = stats.capabilities || {};
  const latency = stats.latency_ms || {};
  const latencyData = Object.entries(LATENCY_LABEL).filter(([key]) => latency[key]?.count).map(([key, label]) => ({ name: label, avg: latency[key].avg, p95: latency[key].p95 }));
  const categoryData = Object.entries(caps.by_category || {}).map(([key, value]) => ({ name: CATEGORY_LABEL[key] || key, value }));
  const governance = stats.governance?.counts || null;

  return (
    <div className="p-6" style={{ maxWidth: 1200 }}>
      <h1 style={{ fontSize: 22, fontWeight: 600, marginBottom: 4 }}>Statistics</h1>
      <p className="text-secondary mb-2">Measured by CALI's runtimes. No measurement is shown as unknown, never as zero.</p>
      <div className="flex items-center gap-3 mb-4">
        <select className="select" aria-label="Time window" value={days} onChange={e => setDays(Number(e.target.value))}>
          {WINDOWS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <span className="text-xs text-muted">{stats.samples} samples since {since(stats.since)} · measured {new Date(stats.measured_at).toLocaleTimeString()}</span>
        {error && <span className="text-xs text-warning">{error}</span>}
      </div>

      <div className="diagnostic-tabs" role="tablist" aria-label="Statistics sections">
        {[['overview', 'Overview'], ['pipeline', 'Pipeline'], ['governance', 'Action Governance']].map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id}
            className={`diagnostic-tab ${tab === id ? 'diagnostic-tab-active' : ''}`}
            onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {tab === 'overview' && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, marginBottom: 24 }}>
        {[
          { label: 'Conversation turns', value: stats.turns?.total ? stats.turns.total : (stats.samples ? 0 : null) },
          { label: 'Capability requests', value: caps.total ? caps.total : (stats.samples ? 0 : null) },
          { label: 'Pointing success', value: caps.pointing_success_rate === null || caps.pointing_success_rate === undefined ? null : `${Math.round(caps.pointing_success_rate * 100)}% of ${caps.pointing_attempts}` },
          { label: 'Own voice ignored', value: stats.samples ? stats.own_speech_ignored : null },
        ].map(m => (
          <div key={m.label} className="card" style={{ textAlign: 'center' }}>
            <div className="text-xs text-muted mb-1">{m.label}</div>
            <div style={{ fontSize: 28, fontWeight: 700, color: 'white' }}>{known(m.value)}</div>
          </div>
        ))}
        <div className="card" style={{ gridColumn: '1 / -1' }}>
          <div className="card-title mb-2">Turns by where they came from</div>
          {Object.keys(stats.turns?.by_origin || {}).length ? Object.entries(stats.turns.by_origin).map(([origin, count]) => <span key={origin} className="badge" style={{ marginRight: 8 }}>{origin}: {count}</span>) : <span className="text-xs text-muted">No turns measured in this window.</span>}
          <div className="card-title mb-2 mt-4">Spoken replies</div>
          {Object.keys(stats.speech_playback || {}).length ? Object.entries(stats.speech_playback).map(([outcome, count]) => <span key={outcome} className="badge" style={{ marginRight: 8 }}>{outcome}: {count}</span>) : <span className="text-xs text-muted">No playback reported by the Orb in this window.</span>}
        </div>
      </div>}

      {tab === 'pipeline' && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        <div className="card">
          <div className="card-title mb-4">Latency, average and 95th percentile (ms)</div>
          {latencyData.length ? <ResponsiveContainer width="100%" height={250}>
            <BarChart data={latencyData}>
              <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#8a8aa0' }} />
              <YAxis tick={{ fontSize: 12, fill: '#8a8aa0' }} />
              <Tooltip contentStyle={{ background: '#1a1a25', border: '1px solid #2a2a3a', borderRadius: 8 }} />
              <Bar dataKey="avg" fill="#3b82f6" radius={[4, 4, 0, 0]} />
              <Bar dataKey="p95" fill="#7c3aed" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer> : <p className="text-xs text-muted">No latency measured in this window.</p>}
        </div>
        <div className="card">
          <div className="card-title mb-4">Measurements</div>
          <table style={{ width: '100%', textAlign: 'left' }}><thead><tr><th>Stage</th><th>Samples</th><th>Average</th><th>p50</th><th>p95</th><th>Last</th></tr></thead>
            <tbody>{Object.entries(LATENCY_LABEL).map(([key, label]) => { const row = latency[key] || {}; return <tr key={key}><td>{label}</td><td>{row.count || 0}</td><td>{known(row.avg, ' ms')}</td><td>{known(row.p50, ' ms')}</td><td>{known(row.p95, ' ms')}</td><td>{known(row.last, ' ms')}</td></tr>; })}</tbody></table>
          <div className="text-xs text-muted mt-2">Language model throughput (last call): {known(stats.intelligence?.tokens_per_second_last, ' tokens/s')} · failed calls {known(stats.intelligence?.failed_calls)} · timed out {known(stats.intelligence?.timed_out_calls)}</div>
        </div>
      </div>}

      {tab === 'governance' && <div className="flex flex-col gap-4 mt-4">
        <div className="card">
          <div className="card-title mb-4">Core-4 and Hard Admission{stats.governance?.authority ? ` · authority ${stats.governance.authority}, policy version ${stats.governance.policy_version}` : ''}</div>
          {governance ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 16 }}>
            {[['Evaluated', governance.evaluated], ['Permitted', governance.permitted], ['Permits used', governance.consumed], ['Refused at use', governance.consume_refused], ['Revoked', governance.revoked]].map(([label, value]) =>
              <div key={label} className="p-3 rounded-md" style={{ background: 'var(--color-surface-raised)' }}><div className="text-xs text-muted mb-1">{label}</div><div style={{ fontSize: 24, fontWeight: 600 }}>{known(value)}</div></div>)}
          </div> : <p className="text-xs text-warning">Governance counts are unavailable: {stats.governance?.unavailable || 'not reported'}.</p>}
          <div className="text-xs text-muted mt-2">These counts are for the governance runtime's current process.</div>
        </div>
        <div className="card">
          <div className="card-title mb-4">Outcomes of her requests</div>
          {categoryData.length ? <ResponsiveContainer width="100%" height={240}>
            <BarChart data={categoryData}><XAxis dataKey="name" tick={{ fontSize: 11, fill: '#8a8aa0' }} /><YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#8a8aa0' }} />
              <Tooltip contentStyle={{ background: '#1a1a25', border: '1px solid #2a2a3a', borderRadius: 8 }} /><Bar dataKey="value" fill="#22c55e" radius={[4, 4, 0, 0]} /></BarChart>
          </ResponsiveContainer> : <p className="text-xs text-muted">No capability requests measured in this window.</p>}
          <div className="text-xs text-muted mt-2">Evidence journal: {stats.evidence?.available ? `${stats.evidence.invocations} invocations, ${stats.evidence.pending_preservation} awaiting preservation in A.I.M.S., ${stats.evidence.interrupted_by_restart} interrupted by a restart` : `unavailable${stats.evidence?.error ? `: ${stats.evidence.error}` : ''}`}</div>
        </div>
      </div>}
    </div>
  );
}
