import React, { useEffect, useMemo, useState } from 'react';
import { Cable, CircleCheck, CircleOff, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { tools } from '../services/api';

const GOOD = { color: '#86efac', background: 'rgba(34, 197, 94, .14)' };
const WAIT = { color: '#facc15', background: 'rgba(245, 158, 11, .14)' };
const BAD = { color: '#fca5a5', background: 'rgba(239, 68, 68, .14)' };
const IDLE = { color: '#cbd5e1', background: 'rgba(148, 163, 184, .14)' };
// Connection states as CALI's runtime measured them for the profile it enforces.
const CONNECTION = {
  ready: ['Ready', GOOD], executing: ['Executing', GOOD], reachable: ['Reachable', GOOD],
  connecting: ['Connecting…', WAIT], configured: ['Configured · off', IDLE], status_only: ['Status only', IDLE],
  unavailable: ['Unavailable', BAD], rejected: ['Rejected', BAD], failed: ['Failed', BAD],
};

function connection(tool) {
  if (!tool.wired && tool.source !== 'live_runtime') return ['Not wired', IDLE, tool.connection?.reason];
  const state = tool.connection?.state || (tool.wired ? 'configured' : 'unavailable');
  const [label, style] = CONNECTION[state] || [state, IDLE];
  return [label, style, tool.connection?.reason || tool.connection?.detail || tool.readiness?.detail];
}
export default function ToolsPermissions({ profileId }) {
  const [inventory, setInventory] = useState({ tools: [], runtime_connected: false, runtime_error: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState('');

  async function load() {
    if (!profileId) return;
    setLoading(true); setError('');
    try { setInventory(await tools.inventory(profileId)); }
    catch (reason) { setError(String(reason)); }
    finally { setLoading(false); }
  }

  useEffect(() => { void load(); }, [profileId]);

  async function toggleTool(id) {
    const updated = inventory.tools.map(tool => tool.id === id ? { ...tool, enabled: !tool.enabled } : tool);
    setSaving(id);
    try {
      const saved = await tools.update(profileId, updated.map(tool => ({ id: tool.id, name: tool.name, description: tool.description, enabled: tool.enabled, requires_approval: tool.requires_approval, category: tool.category })));
      const savedById = Object.fromEntries(saved.map(tool => [tool.id, tool]));
      setInventory(current => ({ ...current, tools: current.tools.map(tool => ({ ...tool, ...(savedById[tool.id] || {}), profile_configured: Boolean(savedById[tool.id]) })) }));
      setError('');
    } catch (reason) { setError(String(reason)); }
    finally { setSaving(''); }
  }

  const grouped = useMemo(() => inventory.tools.reduce((groups, tool) => {
    const category = tool.category || 'General';
    groups[category] = [...(groups[category] || []), tool];
    return groups;
  }, {}), [inventory.tools]);
  const wiredCount = inventory.tools.filter(tool => tool.wired).length;
  const notWiredCount = inventory.tools.length - wiredCount;
  const enabledCount = inventory.tools.filter(tool => tool.enabled).length;
  const googleTools = inventory.tools.filter(tool => tool.category?.toLowerCase() === 'google');

  return (
    <div className="p-6" style={{ maxWidth: 1100 }}>
      <div className="flex items-center justify-between" style={{ gap: 16, marginBottom: 4 }}>
        <div><h1 style={{ fontSize: 22, fontWeight: 600 }}>Tools &amp; Permissions</h1><p className="text-secondary" style={{ marginTop: 4 }}>Live capability status and saved profile switches. A switch does not grant execution authority.</p></div>
        <button className="btn btn-ghost" type="button" onClick={() => void load()} disabled={loading}><RefreshCw size={14} /> {loading ? 'Checking…' : 'Refresh'}</button>
      </div>

      <div className="card" style={{ margin: '20px 0', display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
        {[
          ['Wired', wiredCount, 'Live runtime capability registry'],
          ['Not wired', notWiredCount, 'Known but unavailable here'],
          ['Profile ON', enabledCount, 'Saved profile settings'],
          ['Google ON', googleTools.filter(tool => tool.enabled).length, 'Gmail, Calendar, Drive, Contacts'],
        ].map(([label, value, detail]) => <div key={label} style={{ padding: 12, borderRadius: 8, background: 'var(--color-surface-raised)' }}><div className="text-xs text-muted">{label}</div><div style={{ fontSize: 22, fontWeight: 700, marginTop: 3 }}>{value}</div><div className="text-xs text-muted">{detail}</div></div>)}
      </div>

      {error && <p role="alert" className="text-danger" style={{ marginBottom: 12 }}>{error}</p>}
      {profileId && !loading && inventory.runtime_connected && !inventory.enforced && <div className="card" style={{ borderColor: 'var(--color-warning)', marginBottom: 16 }}><div className="text-warning text-sm">This profile is not the one CALI's runtime is enforcing{inventory.enforced_profile_id ? ` (in force: ${inventory.enforced_profile_id})` : ''}.</div><div className="text-xs text-muted" style={{ marginTop: 5 }}>Switches here are saved to this profile only; connection states shown are for the profile in force.</div></div>}
      {inventory.runtime_error && <div className="card" style={{ borderColor: 'var(--color-warning)', marginBottom: 16 }}><div className="flex items-center gap-2 text-warning"><CircleOff size={15} /> Live runtime registry unavailable</div><div className="text-xs text-muted" style={{ marginTop: 5 }}>{inventory.runtime_error}</div><div className="text-xs text-muted" style={{ marginTop: 5 }}>Wired status is limited to the last successful read; not-wired entries are not executable.</div></div>}
      {!profileId ? <p>Select a profile in Overview to view its tool settings.</p> : loading ? <p>Loading capability inventory…</p> : null}
      {!loading && !inventory.tools.length && <div className="card">No capability records were returned. The panel cannot infer tools from profile settings alone.</div>}

      <div className="flex flex-col gap-4">
        {Object.entries(grouped).map(([category, categoryTools]) => <div key={category} className="card">
          <div className="flex items-center justify-between" style={{ marginBottom: 12 }}><div className="card-title">{category}</div><span className="text-xs text-muted">{categoryTools.length} tool{categoryTools.length === 1 ? '' : 's'}</span></div>
          <div className="flex flex-col gap-2">
            {categoryTools.map(tool => {
              const [label, color, why] = connection(tool);
              return <div key={tool.id} className="flex items-center gap-3 p-3 rounded-md" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border-subtle)' }}>
                {tool.requestable === false ? <span className="text-xs text-muted" style={{ width: 36, flexShrink: 0 }}>status</span> : <button type="button" className={`toggle ${tool.enabled ? 'active' : ''}`} role="switch" aria-checked={Boolean(tool.enabled)} aria-label={`Turn ${tool.name} ${tool.enabled ? 'off' : 'on'}`} onClick={() => void toggleTool(tool.id)} disabled={saving === tool.id} style={{ flexShrink: 0 }} />}
                <div style={{ flex: 1, minWidth: 0 }}><div className="flex items-center gap-2"><div className="text-sm font-medium">{tool.name}</div>{tool.category?.toLowerCase() === 'google' && <span className="text-xs text-muted">Google</span>}</div><div className="text-xs text-muted">{tool.description}</div><div className="text-xs text-muted" style={{ marginTop: 4 }}>ID: {tool.id}</div></div>
                <div style={{ display: 'grid', gap: 5, justifyItems: 'end' }}><span className="badge" title={why || ''} style={{ color: color.color, background: color.background }}>{tool.wired ? <Cable size={11} /> : <CircleOff size={11} />} {label}{tool.executing ? ` (${tool.executing})` : ''}</span>{why && <span className="text-xs text-muted" style={{ maxWidth: 260, textAlign: 'right' }}>{why}</span>}{tool.requires_approval ? <span className="badge badge-warning"><ShieldAlert size={10} /> Approval required</span> : <span className="badge badge-healthy"><ShieldCheck size={10} /> No profile approval flag</span>}</div>
              </div>;
            })}
          </div>
        </div>)}
      </div>

      <div className="card" style={{ marginTop: 16 }}><div className="card-title flex items-center gap-2"><CircleCheck size={16} /> What these switches mean</div><p className="text-xs text-muted" style={{ marginTop: 8 }}>ON/OFF is the saved profile setting, the same one Diagnostics' live test switches change; CALI's runtime applies it immediately, without a restart. The badge is the connection CALI's runtime measured: Configured (off), Connecting, Reachable, Ready, Executing, Unavailable, Rejected or Failed. A Google tool can be switched ON as a profile preference while remaining Not wired until an authenticated Google connector is registered. Neither state grants an execution permit.</p></div>
    </div>
  );
}
