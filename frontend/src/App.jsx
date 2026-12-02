import React, { useState, useEffect } from 'react';
import { auth, beginMemorySession, endMemorySession, profiles, getCached, subscribeApiStatus } from './services/api';
import Layout from './components/Layout';
import Overview from './panels/Overview';
import SpeechListening from './panels/SpeechListening';
import LearningDevelopment from './panels/LearningDevelopment';
import IntelligenceModels from './panels/IntelligenceModels';
import ToolsPermissions from './panels/ToolsPermissions';
import AppearanceMotion from './panels/AppearanceMotion';
import LiveTest from './panels/LiveTest';
import Statistics from './panels/Statistics';
import Diagnostics from './panels/Diagnostics';
import Conversations from './panels/Conversations';
import DockingBay from './panels/DockingBay';
import DiagnosticChat from './components/DiagnosticChat';
import CameraSensors from './panels/CameraSensors';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

function Login({ onLogin }) {
  const [email, setEmail] = useState('owner@orb.system');
  const [password, setPassword] = useState('orb-owner-2026');
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    try {
      const res = await auth.login(email, password);
      localStorage.setItem('orb_token', res.access_token);
      onLogin(res);
    } catch (err) {
      setError('Invalid credentials');
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--color-bg)' }}>
      <div className="card" style={{ width: 360 }}>
        <h2 style={{ marginBottom: 4, fontSize: 20 }}>ORB Dock Station</h2>
        <p className="text-secondary" style={{ marginBottom: 24, fontSize: 13 }}>Owner authentication required</p>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <input className="input" placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} />
          <input className="input" type="password" placeholder="Password" value={password} onChange={e => setPassword(e.target.value)} />
          {error && <p className="text-danger text-sm">{error}</p>}
          <button className="btn btn-primary" type="submit">Sign In</button>
        </form>
      </div>
    </div>
  );
}

// The detached conversation window shares the station's login and the chat session; it opens no
// memory session of its own and loads no profile pages.
const CONVERSATION_VIEW = new URLSearchParams(window.location.search).get('view') === 'conversation';

export default function App() {
  const [user, setUser] = useState(null);
  const [activePanel, setActivePanel] = useState('docking');
  const [profileId, setProfileId] = useState(null);
  const [connectionState, setConnectionState] = useState('offline');

  useEffect(() => subscribeApiStatus(({ status }) => {
    setConnectionState(status === 'connected' ? 'connected' : status);
  }), []);

  useEffect(() => {
    if (!isTauri()) return;
    const subscription = listen('orbot:show-docking-bay', () => setActivePanel('docking'));
    return () => { void subscription.then(stop => stop()); };
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('orb_token');
    if (token) setUser({ token });
    const cached = getCached('/profiles');
    if (cached?.data?.length) setProfileId(cached.data[0].id);
  }, []);

  useEffect(() => {
    if (!user || CONVERSATION_VIEW) return;
    beginMemorySession().catch(() => {});
    let active = true;
    let retryTimer;
    const loadProfiles = async () => {
      try {
        const list = await profiles.list();
        if (active && list.length) setProfileId(current => current || list[0].id);
      } catch {
        // The backend can start after the Dock WebView. Keep retrying so a
        // transient startup race cannot leave every profile page empty.
      } finally {
        if (active && !profileId) retryTimer = window.setTimeout(loadProfiles, 2000);
      }
    };
    void loadProfiles();
    window.addEventListener('pagehide', endMemorySession);
    return () => { active = false; window.clearTimeout(retryTimer); endMemorySession(); window.removeEventListener('pagehide', endMemorySession); };
  }, [user, profileId]);

  if (!user) return <Login onLogin={setUser} />;

  // The detached conversation window: the same diagnostic chat session, on its own.
  const query = new URLSearchParams(window.location.search);
  if (CONVERSATION_VIEW) {
    return <div className="p-4" style={{ height: '100vh', overflow: 'auto', boxSizing: 'border-box' }}>
      <DiagnosticChat detached initialSessionId={query.get('session') || ''} />
    </div>;
  }

  const panels = {
    docking: <DockingBay />,
    camera: <CameraSensors />,
    overview: <Overview onSelectProfile={setProfileId} activeProfile={profileId} />,
    learning: <LearningDevelopment />,
    speech: <SpeechListening profileId={profileId} />,
    intelligence: <IntelligenceModels profileId={profileId} />,
    tools: <ToolsPermissions profileId={profileId} />,
    appearance: <AppearanceMotion profileId={profileId} />,
    live_test: <LiveTest profileId={profileId} />,
    statistics: <Statistics profileId={profileId} />,
    diagnostics: <Diagnostics />,
    conversations: <Conversations profileId={profileId} />,
  };

  return (
    <Layout activePanel={activePanel} onNavigate={setActivePanel} user={user} connectionState={connectionState}>
      {panels[activePanel] || panels.overview}
    </Layout>
  );
}
