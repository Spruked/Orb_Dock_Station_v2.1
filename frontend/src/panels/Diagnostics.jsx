import React, { useState, useEffect, useRef } from 'react';
import { diagnostics } from '../services/api';
import OperatorVoiceControls from '../components/OperatorVoiceControls';
import LiveTestControls from '../components/LiveTestControls';
import { invoke, isTauri } from '@tauri-apps/api/core';

const LIVE_POLL_MS = 1500;
// What happened to the spoken side of a reply, as the runtime recorded it.
const PLAYBACK_LABEL = {
  pending: 'Waiting to be spoken', played: 'Spoken by the Orb', by_requester: 'Spoken',
  interrupted: 'Spoken, interrupted', cancelled: 'Not spoken (reply cancelled)',
  not_spoken_voice_paused: 'Not spoken (voice paused)', failed: 'Not spoken (playback failed)',
  expired: 'Not spoken (no Orb played it in time)', no_audio: 'Not spoken (no audio produced)',
};

function timestampFor(item) {
  return item?.at || item?.created_at || item?.timestamp || item?.captured_at || '';
}

function formatDate(value, fallback = 'Time unavailable') {
  const parsed = Date.parse(value || '');
  return Number.isNaN(parsed) ? fallback : new Date(parsed).toLocaleString();
}

function formatTime(value, fallback = 'Time unavailable') {
  const parsed = Date.parse(value || '');
  return Number.isNaN(parsed) ? fallback : new Date(parsed).toLocaleTimeString();
}

function normalizeMessage(item) {
  return { ...item, role: item.actor || item.role, at: timestampFor(item) };
}

async function writeClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  if (!copied) throw new Error('Clipboard access is unavailable in this browser context.');
}

export default function Diagnostics() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [clock, setClock] = useState(Date.now());
  const [activeSection, setActiveSection] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem('orb-diagnostics-chat') || '[]'); } catch { return []; }
  });
  const [chatSessionId, setChatSessionId] = useState(() => sessionStorage.getItem('orb-diagnostics-chat-session') || '');
  const [chatSessionStatus, setChatSessionStatus] = useState('active');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState('');
  const [chatSessions, setChatSessions] = useState([]);
  const [chatRecords, setChatRecords] = useState(null);
  const [chatProvider, setChatProvider] = useState('Provider/model: awaiting response');
  const [chatCollapsed, setChatCollapsed] = useState(false);
  const chatAbort = useRef(null);
  const liveSeq = useRef(0);
  const dockAudio = useRef(null);
  const [playbackBySeq, setPlaybackBySeq] = useState({});
  const [liveShared, setLiveShared] = useState(null);
  // One conversation: turns spoken to the Orb (and typed elsewhere) appear here as they happen.
  useEffect(() => {
    if (!chatSessionId || chatSessionStatus !== 'active') return undefined;
    let active = true, timer;
    liveSeq.current = 0;
    async function poll() {
      try {
        const result = await diagnostics.chatLive(chatSessionId, liveSeq.current);
        if (!active) return;
        liveSeq.current = result.latest_seq || liveSeq.current;
        setLiveShared(Boolean(result.shared));
        if (result.messages?.length) setChatMessages(current => [...current, ...result.messages.map(normalizeMessage)]);
        if (result.playback?.length) setPlaybackBySeq(current => {
          const next = { ...current };
          for (const item of result.playback) next[item.seq] = item.playback;
          return next;
        });
      } catch { if (active) setLiveShared(null); }
      if (active) timer = setTimeout(poll, LIVE_POLL_MS);
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [chatSessionId, chatSessionStatus]);
  // With no Orb running, the Dock speaks her reply itself so she is always heard.
  function playInDock(audioWav) {
    try {
      dockAudio.current?.pause();
      const bytes = Uint8Array.from(atob(audioWav), char => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
      const audio = new Audio(url);
      dockAudio.current = audio;
      audio.onended = () => URL.revokeObjectURL(url);
      void audio.play().catch(reason => setChatError(`The Dock could not play her reply: ${String(reason)}`));
    } catch (reason) { setChatError(`The Dock could not play her reply: ${String(reason)}`); }
  }
  useEffect(() => {
    let active = true, timer;
    async function load() {
      try { const result = await diagnostics.snapshot(); if (active) { setData(result); setError(''); } }
      catch { if (active) setError('Telemetry unavailable; previous measurements may be stale.'); }
      if (active) timer = setTimeout(load, 5000);
    }
    load();
    const tick = setInterval(() => setClock(Date.now()), 1000);
    async function loadDurableChat() {
      try {
        const result = await diagnostics.chatSessions();
        const sessions = result.sessions || [];
        setChatSessions(sessions);
        const preferred = chatSessionId || sessions[0]?.session_id;
        if (preferred) {
          const session = await diagnostics.chatSession(preferred);
          setChatSessionId(preferred);
          setChatSessionStatus(session.status || 'active');
          setChatMessages((session.messages || []).map(normalizeMessage));
          const latest = [...(session.messages || [])].reverse().find(item => item.actor === 'cali');
          if (latest) setChatProvider(`Provider/model: ${latest.provider || 'unavailable'} / ${latest.model || 'unavailable'}`);
        }
        else {
          const created = await diagnostics.chatCreate();
          setChatSessionId(created.session_id);
          setChatSessionStatus(created.status || 'active');
          setChatMessages([]);
          setChatSessions([{ ...created, message_count: 0 }, ...sessions]);
        }
      } catch { /* telemetry remains usable if the durable chat store is unavailable */ }
    }
    void loadDurableChat();
    return () => { active = false; clearTimeout(timer); clearInterval(tick); };
  }, []);
  useEffect(() => {
    try { sessionStorage.setItem('orb-diagnostics-chat', JSON.stringify(chatMessages)); } catch {}
  }, [chatMessages]);
  useEffect(() => {
    try {
      if (chatSessionId) sessionStorage.setItem('orb-diagnostics-chat-session', chatSessionId);
    } catch {}
  }, [chatSessionId]);
  const sections = Object.entries(data?.sections || {});
  const selected = sections.find(([section]) => section === activeSection)?.[0] || sections[0]?.[0] || '';
  const selectedMeasurements = selected ? data?.sections?.[selected] || {} : {};
  const contextCapturedAt = data?.collected_at || '';
  async function createChatSession() {
    setChatSessionId(''); setChatMessages([]); setChatRecords(null); setChatError('');
    try {
      const created = await diagnostics.chatCreate();
      setChatSessionId(created.session_id);
      setChatSessionStatus(created.status || 'active');
      setChatMessages([]); setChatRecords(null); setChatError('');
      const sessions = await diagnostics.chatSessions();
      setChatSessions(sessions.sessions || []);
    } catch (reason) { setChatError(String(reason)); }
  }
  async function sendChat(event) {
    event?.preventDefault();
    const message = chatInput.trim();
    if (!message || chatBusy) return;
    setChatInput(''); setChatError(''); setChatBusy(true);
    const userMessage = { role: 'owner', text: message, at: new Date().toISOString(), section: selected, capturedAt: contextCapturedAt };
    setChatMessages(current => [...current, userMessage]);
    try {
      chatAbort.current = new AbortController();
      const result = await diagnostics.chat({
        message,
        session_id: chatSessionId || undefined,
        section: selected,
        captured_at: contextCapturedAt || undefined,
        measurements: selectedMeasurements,
      }, chatAbort.current.signal);
      if (result.session_id && !chatSessionId) setChatSessionId(result.session_id);
      setChatSessionStatus('active');
      setChatProvider(`Provider/model: ${result.provider || 'unavailable'} / ${result.model || 'unavailable'}`);
      setChatMessages(current => [...current, normalizeMessage({ role: 'cali', text: result.text || 'CALI returned no diagnostic text.', at: result.captured_at || new Date().toISOString(), section: selected, capturedAt: contextCapturedAt, provider: result.provider, model: result.model, origin: 'typed', spoken_by: result.spoken_by, speech_error: result.speech_error, runtime_turn_seq: result.presentation?.seq })]);
      if (result.presentation?.seq) setPlaybackBySeq(current => ({ ...current, [result.presentation.seq]: result.presentation.playback }));
      if (result.audio_wav) playInDock(result.audio_wav);
      if (result.speech_error) setChatError(`Her text is complete, but speech failed: ${result.speech_error}`);
      const sessions = await diagnostics.chatSessions();
      setChatSessions(sessions.sessions || []);
    } catch (reason) {
      if (reason?.name !== 'AbortError') setChatError(String(reason));
      else setChatError('Generation cancelled.');
    }
    finally { chatAbort.current = null; setChatBusy(false); }
  }
  function cancelChat() {
    chatAbort.current?.abort();
  }
  async function reopenChat(id) {
    if (!id) return;
    try {
      const session = await diagnostics.chatSession(id);
      setChatSessionId(id); setChatSessionStatus(session.status || 'active'); setChatMessages((session.messages || []).map(normalizeMessage)); setChatRecords(null); setChatError('');
      const latest = [...(session.messages || [])].reverse().find(item => item.actor === 'cali');
      if (latest) setChatProvider(`Provider/model: ${latest.provider || 'unavailable'} / ${latest.model || 'unavailable'}`);
    } catch (reason) { setChatError(String(reason)); }
  }
  async function loadChatRecords(kind) {
    if (!chatSessionId) return;
    try {
      const result = kind === 'development' ? await diagnostics.chatDevelopmentLog(chatSessionId) : await diagnostics.chatGlyphTrace(chatSessionId);
      setChatRecords({ kind, items: result.events || [] });
    } catch (reason) { setChatError(String(reason)); }
  }
  async function copyBrief() {
    try {
      const exported = chatSessionId ? await diagnostics.chatExport(chatSessionId) : null;
      const messages = exported?.session?.messages || chatMessages;
      const transcript = messages.map(item => `${item.role === 'owner' || item.actor === 'owner' ? 'Owner' : item.role === 'system' || item.actor === 'system' ? 'System' : 'CALI'} (${formatDate(timestampFor(item))})\n${item.text || ''}`).join('\n\n');
      const context = selected ? `Current context: ${selected} captured ${contextCapturedAt || 'unknown'}\n\n` : '';
      await writeClipboard(`${context}${transcript}` || 'No diagnostic conversation content is available.');
    } catch (reason) { setChatError(String(reason)); }
  }
  async function copyResponse(text) {
    try { await writeClipboard(text); }
    catch (reason) { setChatError(String(reason)); }
  }
  async function detachedWindow(action) {
    if (!isTauri()) { setChatError('Detached Diagnostics is available in the Dock Station desktop app.'); return; }
    try { await invoke('diagnostics_window', { action }); }
    catch (reason) { setChatError(String(reason)); }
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
    <section className="card diagnostics-chat" aria-label="CALI Admin Diagnostic Chat">
      <div className="card-header">
        <div>
          <h2 className="card-title">CALI Admin Diagnostic Chat</h2>
          <div className="text-xs text-muted" style={{ marginTop: 4 }}>Admin only · she answers in text and voice, docked or released · {liveShared === true ? 'one conversation with what you say to the Orb' : liveShared === false ? 'no Orb running: the Dock speaks her replies' : 'Orb state unknown'} · execution off</div>
          <div style={{ marginTop: 8 }}><OperatorVoiceControls compact /></div>
        </div>
        <div className="flex gap-2 items-center">
          <select className="select" aria-label="Diagnostic session" value={chatSessionId} onChange={event => event.target.value ? void reopenChat(event.target.value) : void createChatSession()}>
            <option value="">New diagnostic session</option>
            {chatSessions.map(session => <option key={session.session_id} value={session.session_id}>{formatDate(session.updated_at)} · {session.status === 'closed' ? 'Closed · ' : ''}{session.session_id.slice(0, 8)}</option>)}
          </select>
        <button className="btn btn-ghost" type="button" aria-expanded={!chatCollapsed} onClick={() => setChatCollapsed(value => !value)}>{chatCollapsed ? 'Expand' : 'Collapse'}</button>
        <button className="btn btn-ghost" type="button" onClick={() => void copyBrief()} disabled={!chatMessages.length}>Export / copy brief</button>
        <button className="btn btn-ghost" type="button" onClick={() => void detachedWindow('open')}>Detach</button>
        <button className="btn btn-ghost" type="button" onClick={() => void detachedWindow('top')}>Always on top</button>
        <button className="btn btn-ghost" type="button" onClick={() => void detachedWindow('reposition')}>Reposition</button>
        <button className="btn btn-ghost" type="button" onClick={() => void detachedWindow('close')}>Reattach</button>
        </div>
      </div>
      {!chatCollapsed && <>
          <div className="diagnostics-chat-context">
        Context attached: {selected || 'none'}{contextCapturedAt ? `, captured ${formatTime(contextCapturedAt)}` : ', no fresh snapshot'} · {chatProvider} · Session: {chatSessionStatus}
      </div>
      <div className="diagnostics-chat-transcript" aria-live="polite">
        {!chatMessages.length && <div className="text-secondary">Ask CALI about the measurements, or paste analysis from GPT or Codex.</div>}
        {chatMessages.map((item, index) => <div className={`diagnostics-chat-message diagnostics-chat-${item.role}`} key={`${item.at}-${index}`}>
          <div className="flex justify-between items-center text-xs text-muted"><span>{item.role === 'owner' ? 'Owner' : item.role === 'system' ? 'System' : 'CALI'} · {formatTime(item.at)}{item.origin === 'voice' ? ' · spoken to the Orb' : item.origin && item.origin !== 'typed' ? ` · from ${item.origin}` : ''}{item.role === 'cali' && (item.runtime_turn_seq ? ` · ${(playbackBySeq[item.runtime_turn_seq] === 'by_requester' && item.spoken_by === 'dock' ? 'Spoken by the Dock' : PLAYBACK_LABEL[playbackBySeq[item.runtime_turn_seq]]) || (item.spoken_by === 'dock' ? 'Spoken by the Dock' : item.spoken_by === 'orb' ? 'Sent to the Orb to speak' : 'Speech status unknown')}` : item.speech_error ? ' · Not spoken (speech failed)' : '')}</span>{item.role === 'cali' && <button className="btn btn-ghost" type="button" onClick={() => void copyResponse(item.text)}>Copy</button>}</div>
          <div style={{ whiteSpace: 'pre-wrap' }}>{item.text}</div>
          {item.section && <div className="text-xs text-muted" style={{ marginTop: 6 }}>Context: {item.section} · {item.capturedAt ? formatTime(item.capturedAt) : 'unknown'}</div>}
        </div>)}
        {chatBusy && <div className="text-secondary">CALI is analyzing the attached evidence…</div>}
      </div>
      {chatError && <div role="alert" className="text-warning" style={{ margin: '10px 0' }}>{chatError}</div>}
      <form onSubmit={sendChat}>
          <textarea className="textarea" rows={5} maxLength={2000} value={chatInput} onChange={event => setChatInput(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendChat(event); } }}
          placeholder={chatSessionStatus === 'closed' ? 'This diagnostic session is closed; select New diagnostic session.' : 'Ask CALI about diagnostics, or paste analysis from GPT or Codex…'} disabled={chatBusy || chatSessionStatus === 'closed'} />
        <div className="flex justify-between items-center" style={{ marginTop: 8 }}>
          <span className="text-xs text-muted">Enter to send · Shift+Enter for a new line · {chatInput.length}/2,000 characters</span>
          <div className="flex gap-2">
            {chatBusy && <button className="btn btn-ghost" type="button" onClick={cancelChat}>Cancel generation</button>}
            <button className="btn btn-primary" type="submit" disabled={chatBusy || chatSessionStatus === 'closed' || !chatInput.trim()}>Send</button>
          </div>
        </div>
      </form>
      <div className="flex gap-2" style={{ marginTop: 10 }}>
        <button className="btn btn-ghost" type="button" onClick={() => void loadChatRecords('development')} disabled={!chatSessionId}>Development log</button>
        <button className="btn btn-ghost" type="button" onClick={() => void loadChatRecords('glyph')} disabled={!chatSessionId}>Glyph Trace</button>
      </div>
      {chatRecords && <pre className="diagnostics-chat-records">{JSON.stringify(chatRecords.items, null, 2)}</pre>}
      </>}
    </section>
  </div>;
}
