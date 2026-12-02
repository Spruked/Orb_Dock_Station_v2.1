import React, { useEffect, useState } from 'react';
import { learning } from '../services/api';

// Seed files: untrusted content the owner offers CALI to learn from. Drop a file, review what it would
// teach her, and authorize explicitly. The original is preserved in A.I.M.S. as soon as it is staged;
// nothing reaches her SKG until authorization, and what does is recorded as unverified evidence.
const ACCEPT = '.txt,.md,.markdown,.json,.jsonl,.ndjson,.csv';
const STATUS = { staged: 'Awaiting review', duplicate: 'Duplicate (nothing included)', ingesting: 'Ingesting…', ingested: 'Learned (unverified)',
  partially_ingested: 'Partly learned: some items failed', failed: 'Failed', rejected: 'Rejected' };

function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] || '');
    reader.onerror = () => reject(reader.error || new Error('The file could not be read'));
    reader.readAsDataURL(file);
  });
}

export default function SeedImport() {
  const [imports, setImports] = useState([]);
  const [kinds, setKinds] = useState([]);
  const [selected, setSelected] = useState(null);
  const [decisions, setDecisions] = useState({});
  const [source, setSource] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    try { const result = await learning.seeds(); setImports(result.imports || []); setKinds(result.kinds || []); setError(''); }
    catch (reason) { setError(`Seed imports unavailable: ${String(reason)}`); }
  }
  useEffect(() => { void load(); }, []);

  async function open(id) {
    try { const record = await learning.seed(id); setSelected(record); setDecisions({}); setConfirm(false); }
    catch (reason) { setError(String(reason)); }
  }

  async function stage(files) {
    const file = files?.[0];
    if (!file) return;
    setBusy(true); setError(''); setNotice('');
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('The file is larger than 5 MiB');
      const record = await learning.stageSeed({ filename: file.name, content_base64: await readAsBase64(file), source: source.trim() || undefined });
      setSelected(record); setDecisions({}); setConfirm(false);
      setNotice(`${file.name} staged: original preserved in A.I.M.S. (SHA-256 ${record.sha256.slice(0, 12)}…). Review it below; nothing has been learned yet.`);
      await load();
    } catch (reason) { setError(`Not staged: ${String(reason)}`); }
    finally { setBusy(false); }
  }

  function decision(item) { return { include: item.include, kind: item.kind, ...(decisions[item.index] || {}) }; }
  function setDecision(index, patch) { setDecisions(current => ({ ...current, [index]: { ...(current[index] || {}), ...patch } })); }

  async function authorize() {
    if (!selected || !confirm) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const list = selected.items.map(item => ({ index: item.index, ...decision(item) }));
      const result = await learning.authorizeSeed(selected.import_id, list);
      setSelected(result);
      const learned = result.items.filter(item => item.evidence_id).length;
      const failed = result.items.filter(item => item.error).length;
      setNotice(`${learned} item(s) recorded in CALI's SKG as unverified evidence${failed ? `; ${failed} failed (see each item)` : ''}.`);
      await load();
    } catch (reason) { setError(`Not authorized: ${String(reason)}`); }
    finally { setBusy(false); }
  }

  async function reject() {
    if (!selected) return;
    setBusy(true);
    try { setSelected(await learning.rejectSeed(selected.import_id)); setNotice('Import rejected. The preserved original stays in A.I.M.S.'); await load(); }
    catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  }

  const reviewable = selected && ['staged', 'duplicate'].includes(selected.status);
  const included = selected ? selected.items.filter(item => decision(item).include).length : 0;

  return <div className="card">
    <div className="card-title" style={{ marginBottom: 8 }}>Seed files</div>
    <p className="text-xs text-muted" style={{ marginBottom: 10 }}>Offer CALI a file to learn from (.txt, .md, .json, .jsonl, .csv, up to 5 MiB). Its contents are treated as untrusted data and never run. The original is preserved in A.I.M.S. as soon as it is staged; you review and authorize what she learns, and it is recorded as unverified evidence. Desktop ORBS only; Website ORBS keeps its own.</p>
    <label className="text-xs text-muted" style={{ display: 'block', marginBottom: 8 }}>Where this file came from (optional)
      <input className="input" value={source} maxLength={300} onChange={e => setSource(e.target.value)} placeholder="e.g. my project notes, exported from Notion" /></label>
    <div role="button" tabIndex={0} aria-label="Drop a seed file here or choose one"
      onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
      onDrop={e => { e.preventDefault(); setDragging(false); void stage(e.dataTransfer.files); }}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') document.getElementById('seed-file-input')?.click(); }}
      onClick={() => document.getElementById('seed-file-input')?.click()}
      style={{ border: `2px dashed ${dragging ? 'var(--color-primary, #7c3aed)' : 'var(--color-border)'}`, borderRadius: 10, padding: 22, textAlign: 'center', cursor: 'pointer' }}>
      {busy ? 'Working…' : 'Drop a seed file here, or click to choose one'}
      <input id="seed-file-input" type="file" accept={ACCEPT} style={{ display: 'none' }} onChange={e => { void stage(e.target.files); e.target.value = ''; }} />
    </div>
    {error && <div role="alert" className="text-danger text-sm" style={{ marginTop: 8 }}>{error}</div>}
    {notice && <div role="status" className="text-sm" style={{ marginTop: 8 }}>{notice}</div>}

    {imports.length > 0 && <table className="text-xs" style={{ width: '100%', marginTop: 12, textAlign: 'left' }}>
      <thead><tr><th>File</th><th>Version</th><th>Status</th><th>Items</th><th>SHA-256</th><th>Staged</th><th /></tr></thead>
      <tbody>{imports.map(item => <tr key={item.import_id}>
        <td>{item.filename}</td><td>{item.version}</td><td>{STATUS[item.status] || item.status}</td>
        <td>{item.ingested ? `${item.ingested} learned of ${item.item_count}` : item.item_count}{item.failed ? ` · ${item.failed} failed` : ''}</td>
        <td title={item.sha256}>{item.sha256.slice(0, 12)}…</td><td>{new Date(item.staged_at).toLocaleString()}</td>
        <td><button className="btn btn-ghost" onClick={() => void open(item.import_id)}>Open</button></td></tr>)}</tbody>
    </table>}

    {selected && <div style={{ marginTop: 14, borderTop: '1px solid var(--color-border)', paddingTop: 12 }}>
      <div className="text-sm"><strong>{selected.filename}</strong> · {selected.format} · version {selected.version}{selected.previous_import_id ? ` (previous ${selected.previous_import_id})` : ''} · {STATUS[selected.status] || selected.status}</div>
      <div className="text-xs text-muted">SHA-256 {selected.sha256} · {selected.bytes} bytes · source: {selected.source || 'not given'} · A.I.M.S. entry {selected.aims_entry_id}{selected.duplicate_of ? ` · identical to ${selected.duplicate_of}` : ''}</div>
      {selected.errors?.length > 0 && <ul className="text-xs text-warning">{selected.errors.map((item, index) => <li key={index}>{item}</li>)}</ul>}
      <div className="flex flex-col gap-2" style={{ marginTop: 10, maxHeight: 420, overflow: 'auto' }}>
        {selected.items.map(item => { const d = decision(item); return <div key={item.index} className="p-2 rounded-md" style={{ background: 'var(--color-surface-raised)' }}>
          <div className="flex items-center gap-3 text-xs">
            <label><input type="checkbox" disabled={!reviewable} checked={d.include} onChange={e => setDecision(item.index, { include: e.target.checked })} /> Include</label>
            <label>Kind <select className="select" disabled={!reviewable} value={d.kind} onChange={e => setDecision(item.index, { kind: e.target.value })}>{kinds.map(kind => <option key={kind} value={kind}>{kind}</option>)}</select></label>
            <span className="text-muted">proposed {item.proposed_kind}: {item.why}{item.label ? ` · ${item.label}` : ''}</span>
            {item.evidence_id && <span className="text-success">learned · {item.evidence_id}</span>}
            {item.error && <span className="text-danger">{item.error}</span>}
          </div>
          <div className="text-xs" style={{ whiteSpace: 'pre-wrap', marginTop: 4, maxHeight: 120, overflow: 'auto' }}>{item.content}{item.truncated ? ' …(truncated to the item limit)' : ''}</div>
          {item.relations?.length > 0 && <div className="text-xs text-muted">Relation: {item.relations.map(r => `${r.subject} — ${r.predicate} — ${r.object}`).join('; ')}</div>}
        </div>; })}
      </div>
      {reviewable && <div style={{ marginTop: 10 }}>
        <label className="text-sm"><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} /> I authorize CALI to learn from the {included} included item(s) as unverified evidence.</label>
        <div className="flex gap-2" style={{ marginTop: 8 }}>
          <button className="btn btn-primary" disabled={!confirm || !included || busy} onClick={() => void authorize()}>Authorize</button>
          <button className="btn btn-ghost" disabled={busy} onClick={() => void reject()}>Reject import</button>
        </div>
      </div>}
    </div>}
  </div>;
}
