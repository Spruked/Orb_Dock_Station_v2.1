import React, { useState, useEffect, useRef } from 'react';
import { intelligence } from '../services/api';
import { 
  Server, CheckCircle, XCircle, Zap, RotateCcw, 
  Cpu, HardDrive, Thermometer, Settings, Activity,
  ChevronDown, ChevronUp, Play, AlertTriangle
} from 'lucide-react';
import PanelStatus from '../components/PanelStatus';

export default function IntelligenceModels({ profileId }) {
  const [config, setConfig] = useState(null);
  const [gateway, setGateway] = useState(null);
  const [expandedLane, setExpandedLane] = useState(null);
  const [testResults, setTestResults] = useState({});
  const [testingLane, setTestingLane] = useState(null);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // Field edits are saved once typing pauses, not on every keystroke.
  const [saveState, setSaveState] = useState({ status: 'idle', message: '' });
  const configRef = useRef(null);
  const saveTimer = useRef(null);
  const SAVE_DELAY_MS = 800;

  useEffect(() => { if (profileId) load(); }, [profileId]);
  useEffect(() => { configRef.current = config; }, [config]);
  // Leaving the page with a pending edit saves it rather than dropping it.
  useEffect(() => () => { if (saveTimer.current) { clearTimeout(saveTimer.current); void persist(configRef.current); } }, [profileId]);

  function invalidField(next) {
    for (const lane of next?.lanes || []) {
      for (const [field, value] of Object.entries(lane.config || {})) {
        if (typeof value === 'number' && !Number.isFinite(value)) return `${lane.name}: ${field.replace(/_/g, ' ')} must be a number`;
      }
    }
    return '';
  }

  async function persist(next) {
    if (!next || !profileId) return false;
    const problem = invalidField(next);
    if (problem) { setSaveState({ status: 'invalid', message: `Not saved. ${problem}.` }); return false; }
    setSaveState({ status: 'saving', message: 'Saving…' });
    try {
      await intelligence.update(profileId, next);
      setSaveState({ status: 'saved', message: 'Saved.' });
      return true;
    } catch (reason) {
      setSaveState({ status: 'failed', message: `Save failed: ${String(reason)}` });
      return false;
    }
  }

  function scheduleSave(next) {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    setSaveState({ status: 'pending', message: 'Unsaved changes…' });
    saveTimer.current = setTimeout(() => { saveTimer.current = null; void persist(configRef.current); }, SAVE_DELAY_MS);
  }

  async function load() {
    setLoading(true); setError('');
    try { const [c, g] = await Promise.all([intelligence.get(profileId), intelligence.gatewayHealth()]); setConfig(c); setGateway(g); }
    catch (reason) { setError(String(reason)); }
    finally { setLoading(false); }
  }

  async function toggleLane(name) {
    if (!config) return;
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    const lanes = config.lanes.map(l =>
      l.name === name ? { ...l, enabled: !l.enabled } : l
    );
    const next = { ...config, lanes };
    if (await persist(next)) setConfig(next);
  }

  function updateLaneConfig(name, field, value) {
    if (!config) return;
    const lanes = config.lanes.map(l => {
      if (l.name === name) {
        return { ...l, config: { ...l.config, [field]: value } };
      }
      return l;
    });
    const next = { ...config, lanes };
    configRef.current = next;
    setConfig(next);
    scheduleSave(next);
  }

  async function activateLane(name) {
    setSaveState({ status: 'saving', message: 'Selecting lane…' });
    try {
      await intelligence.activateLane(profileId, name);
      setConfig(current => ({ ...current, active_lane: name }));
      setSaveState({ status: 'saved', message: `Selected ${name}.` });
    } catch (reason) {
      setSaveState({ status: 'failed', message: `Selecting ${name} failed: ${String(reason)}` });
    }
  }

  async function runTest(name, type, request) {
    setTestingLane(name);
    try {
      const result = await request(profileId, name);
      setTestResults(prev => ({...prev, [name]: {...prev[name], [type]: result}}));
    } catch (reason) {
      setTestResults(prev => ({...prev, [name]: {...prev[name], [type]: {passed:false, error:String(reason)}}}));
    } finally { setTestingLane(null); }
  }
  async function testConnection(name) { return runTest(name, 'connection', intelligence.testLane); }
  async function testResponse(name) { return runTest(name, 'response', intelligence.testLaneResponse); }

  async function restoreRecommended() {
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    setRestoring(true);
    try {
      await intelligence.restoreRecommended(profileId);
      await load();
      setSaveState({ status: 'saved', message: 'Recommended profile restored.' });
    } catch (reason) {
      setSaveState({ status: 'failed', message: `Restore failed: ${String(reason)}` });
    } finally { setRestoring(false); }
  }

  const providers = [
    { id: 'nvidia', label: 'NVIDIA Nemotron (Reasoning)' },
    { id: 'llama.cpp', label: 'llama.cpp (Universal)' },
    { id: 'Aphrodite', label: 'Aphrodite (Scale)' },
    { id: 'TensorRT-LLM', label: 'TensorRT-LLM (Accelerated)' },
    { id: 'Ollama', label: 'Ollama (Fallback)' },
    { id: 'predicate-logic', label: 'Deterministic / No-LLM' },
  ];

  const quantizations = ['Q2_K', 'Q3_K_S', 'Q3_K_M', 'Q4_0', 'Q4_K_S', 'Q4_K_M', 'Q5_K_S', 'Q5_K_M', 'Q6_K', 'Q8_0', 'FP16', 'FP32'];
  const accelModes = ['cpu', 'cuda', 'rocm', 'metal', 'vulkan', 'tensorrt'];

  return (
    <div className="p-6" style={{ maxWidth: 1200 }}>
      <div className="flex justify-between items-center mb-6">
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 600, marginBottom: 4 }}>Intelligence & Models</h1>
          <p className="text-secondary">Saved model profiles. What CALI is actually using right now is measured under Runtime reasoning below.</p>
        </div>
        <button className="btn btn-ghost text-xs" onClick={restoreRecommended} disabled={restoring}>
          <RotateCcw size={12} /> Restore Recommended
        </button>
      </div>
      <PanelStatus hasData={Boolean(config)} loading={loading} error={error}>{null}</PanelStatus>
      {saveState.message && <div role={saveState.status === 'failed' || saveState.status === 'invalid' ? 'alert' : 'status'}
        className={`text-xs mb-4 ${saveState.status === 'failed' || saveState.status === 'invalid' ? 'text-danger' : 'text-muted'}`}>{saveState.message}</div>}

      {!config && <div className="card text-secondary">Model lanes, provider fields, endpoints, quantization, acceleration, limits, and test controls are unavailable until a saved intelligence profile is available. No model defaults have been invented.</div>}

      {config && <>

      {/* Active lane banner */}
      <div className="card mb-4" style={{ background: 'rgba(124,58,237,0.1)', borderColor: 'var(--color-accent)' }}>
        <div className="flex items-center gap-3">
          <Zap size={20} className="text-accent" />
          <div>
            <div className="text-sm font-medium">Selected profile lane: <span className="text-accent">{config.active_lane}</span></div>
            <div className="text-xs text-muted">
              {config.fallback_enabled ? 'Profile fallback configured' : 'No profile fallback'} 
              &bull; {config.deterministic_fallback ? 'Deterministic profile lane configured' : 'No deterministic profile lane'}
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        {config.lanes.map(lane => {
          const isExpanded = expandedLane === lane.name;
          const testRes = testResults[lane.name];

          return (
            <div key={lane.name} className="card" style={{ padding: isExpanded ? 20 : 16 }}>
              {/* Lane header */}
              <div className="flex items-center gap-3">
                <div 
                  style={{ flexShrink: 0 }}
                  className={`toggle ${lane.enabled ? 'active' : ''}`}
                  onClick={() => toggleLane(lane.name)}
                />

                <div style={{ flex: 1 }}>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">{lane.name}</span>
                    {config.active_lane === lane.name && (
                      <span className="badge" style={{ background: 'var(--color-accent)', color: 'white' }}>Active</span>
                    )}
                    {lane.is_deterministic && (
                      <span className="badge badge-locked">Deterministic</span>
                    )}
                    {lane.local ? (
                      <span className="badge badge-healthy">Local</span>
                    ) : (
                      <span className="badge badge-warning">API</span>
                    )}
                  </div>
                  <div className="text-xs text-muted">
                    {lane.config.provider} &bull; {lane.config.model_id} &bull; Priority {lane.priority}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-secondary">
                    {testRes?.connection ? (testRes.connection.passed ? 'Connection verified' : 'Connection not verified') : 'Not measured'}
                  </span>
                  <button 
                    className="btn btn-ghost text-xs" 
                    style={{ padding: '4px 8px' }}
                    onClick={() => setExpandedLane(isExpanded ? null : lane.name)}
                  >
                    {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>
                </div>
              </div>

              {/* Expanded configuration */}
              {isExpanded && (
                <div className="mt-4 pt-4" style={{ borderTop: '1px solid var(--color-border-subtle)' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    {/* Provider */}
                    <div>
                      <label className="text-xs text-muted">Provider</label>
                      <select 
                        className="select"
                        value={lane.config.provider}
                        onChange={e => updateLaneConfig(lane.name, 'provider', e.target.value)}
                      >
                        {providers.map(p => (
                          <option key={p.id} value={p.id}>{p.label}</option>
                        ))}
                      </select>
                    </div>

                    {/* Model ID */}
                    <div>
                      <label className="text-xs text-muted">Model ID</label>
                      <input 
                        className="input"
                        value={lane.config.model_id}
                        onChange={e => updateLaneConfig(lane.name, 'model_id', e.target.value)}
                      />
                    </div>

                    {/* Endpoint */}
                    <div>
                      <label className="text-xs text-muted">Endpoint</label>
                      <input 
                        className="input"
                        value={lane.config.endpoint}
                        onChange={e => updateLaneConfig(lane.name, 'endpoint', e.target.value)}
                      />
                    </div>

                    {/* Context Window */}
                    <div>
                      <label className="text-xs text-muted">Context Window</label>
                      <input 
                        className="input" type="number"
                        value={lane.config.context_window}
                        onChange={e => updateLaneConfig(lane.name, 'context_window', parseInt(e.target.value))}
                      />
                    </div>

                    {/* Quantization */}
                    <div>
                      <label className="text-xs text-muted">Quantization</label>
                      <select 
                        className="select"
                        value={lane.config.quantization}
                        onChange={e => updateLaneConfig(lane.name, 'quantization', e.target.value)}
                      >
                        {quantizations.map(q => (
                          <option key={q} value={q}>{q}</option>
                        ))}
                      </select>
                    </div>

                    {/* GPU Layers */}
                    <div>
                      <label className="text-xs text-muted">GPU Layers</label>
                      <input 
                        className="input" type="number"
                        value={lane.config.gpu_layers}
                        onChange={e => updateLaneConfig(lane.name, 'gpu_layers', parseInt(e.target.value))}
                      />
                    </div>

                    {/* Acceleration Mode */}
                    <div>
                      <label className="text-xs text-muted">Acceleration</label>
                      <select 
                        className="select"
                        value={lane.config.acceleration_mode}
                        onChange={e => updateLaneConfig(lane.name, 'acceleration_mode', e.target.value)}
                      >
                        {accelModes.map(m => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </div>

                    {/* Temperature */}
                    <div>
                      <label className="text-xs text-muted">Temperature</label>
                      <input 
                        type="range" min={0} max={2} step={0.1}
                        value={lane.config.temperature}
                        onChange={e => updateLaneConfig(lane.name, 'temperature', parseFloat(e.target.value))}
                      />
                      <span className="text-xs text-muted">{lane.config.temperature}</span>
                    </div>

                    {/* Max Tokens */}
                    <div>
                      <label className="text-xs text-muted">Max Tokens</label>
                      <input 
                        className="input" type="number"
                        value={lane.config.max_tokens}
                        onChange={e => updateLaneConfig(lane.name, 'max_tokens', parseInt(e.target.value))}
                      />
                    </div>

                    {/* Top P */}
                    <div>
                      <label className="text-xs text-muted">Top P</label>
                      <input 
                        type="range" min={0} max={1} step={0.05}
                        value={lane.config.top_p}
                        onChange={e => updateLaneConfig(lane.name, 'top_p', parseFloat(e.target.value))}
                      />
                      <span className="text-xs text-muted">{lane.config.top_p}</span>
                    </div>

                    {/* Top K */}
                    <div>
                      <label className="text-xs text-muted">Top K</label>
                      <input 
                        className="input" type="number"
                        value={lane.config.top_k}
                        onChange={e => updateLaneConfig(lane.name, 'top_k', parseInt(e.target.value))}
                      />
                    </div>

                    {/* Repeat Penalty */}
                    <div>
                      <label className="text-xs text-muted">Repeat Penalty</label>
                      <input 
                        className="input" type="number" step={0.1}
                        value={lane.config.repeat_penalty}
                        onChange={e => updateLaneConfig(lane.name, 'repeat_penalty', parseFloat(e.target.value))}
                      />
                    </div>
                  </div>

                  {/* Test buttons */}
                  <div className="flex gap-2 mt-4">
                    <button 
                      className="btn btn-primary text-xs"
                      onClick={() => activateLane(lane.name)}
                      disabled={config.active_lane === lane.name}
                    >
                      <Zap size={12} /> Set Active
                    </button>
                    <button 
                      className="btn btn-ghost text-xs"
                      onClick={() => testConnection(lane.name)}
                      disabled={testingLane === lane.name}
                    >
                      <Activity size={12} /> Test Connection
                    </button>
                    <button 
                      className="btn btn-ghost text-xs"
                      onClick={() => testResponse(lane.name)}
                      disabled={testingLane === lane.name}
                    >
                      <Play size={12} /> Test Response
                    </button>
                  </div>

                  {/* Test results */}
                  {testRes?.connection && (
                    <div className={`mt-3 p-3 rounded-md text-sm ${testRes.connection.passed ? 'text-success' : 'text-danger'}`} style={{ background: 'var(--color-surface-raised)' }}>
                      <div className="font-medium flex items-center gap-2">
                        {testRes.connection.passed ? <CheckCircle size={14} /> : <AlertTriangle size={14} />}
                        Connection: {testRes.connection.passed ? 'Passed' : 'Failed'}
                      </div>
                      <div className="text-xs text-muted mt-1">
                        TTF: {testRes.connection.ttf_ms}ms &bull; Total: {testRes.connection.latency_ms}ms
                      </div>
                    </div>
                  )}

                  {testRes?.response && (
                    <div className={`mt-3 p-3 rounded-md text-sm ${testRes.response.passed ? 'text-success' : 'text-danger'}`} style={{ background: 'var(--color-surface-raised)' }}>
                      <div className="font-medium flex items-center gap-2">
                        {testRes.response.passed ? <CheckCircle size={14} /> : <AlertTriangle size={14} />}
                        Response: {testRes.response.passed ? 'Passed' : 'Failed'}
                      </div>
                      <div className="text-xs text-muted mt-1">
                        TTF: {testRes.response.ttf_ms}ms &bull; Total: {testRes.response.latency_ms}ms
                      </div>
                      <div className="mt-2 p-2 rounded" style={{ background: 'var(--color-bg)', fontFamily: 'monospace', fontSize: 12 }}>
                        {testRes.response.sample_output}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Gateway status */}
      {gateway && (
        <div className="card mt-4">
          <div className="card-title mb-4">Runtime reasoning (measured)</div>
          {gateway.runtime_reachable ? <div className="flex items-center gap-2 text-sm" style={{ flexWrap: 'wrap' }}>
            <Activity size={16} className="text-accent" />
            Provider: <strong>{gateway.provider ?? 'unknown'}</strong>
            <span className="text-secondary">&bull; {gateway.connected === true ? 'Model reachable' : gateway.connected === false ? 'Model not reachable' : 'Reachability unknown'}</span>
            {gateway.models?.length > 0 && <span className="text-secondary">&bull; {gateway.models.join(', ')}</span>}
          </div> : <div className="text-sm text-secondary">Unknown: {gateway.error || 'Communication runtime unreachable'}.</div>}
          {gateway.measured_at && <div className="text-xs text-muted" style={{ marginTop: 6 }}>Measured at {new Date(gateway.measured_at).toLocaleTimeString()}. The runtime chooses its model from its own settings; the lanes above are the saved profile.</div>}
        </div>
      )}</>}
    </div>
  );
}
