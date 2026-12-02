import React, { useState, useEffect, useRef } from 'react';
import { appearance } from '../services/api';
import { Lock, Upload, RotateCcw, Eye, Palette, Sun, Box, Image, Move, CheckCircle } from 'lucide-react';
import caliOrbImage from '../assets/Cybernetic ORBS Assistant Orb.png';
import PanelStatus from '../components/PanelStatus';

// The Expression Mixer: every control has a real effect. Movement is applied by the Motion runtime,
// expression by the desktop Orb's renderer, voice by how her replies are synthesized and played.
const MIXER = [
  ['movement', 'Movement', [
    ['travel_speed', 'Travel speed', 40, 1200, 10, v => `${Math.round(v)} px/s`],
    ['acceleration', 'Acceleration', 0.25, 4, 0.05, v => `${v.toFixed(2)}×`],
    ['fluidity', 'Fluidity', 0, 1, 0.05, v => v.toFixed(2)],
    ['pointer_dwell_s', 'Pointer dwell', 0, 60, 0.5, v => v === 0 ? 'until next instruction' : `${v.toFixed(1)} s`],
  ]],
  ['expression', 'Expression', [
    ['shimmer', 'Shimmer', 0, 1, 0.05, v => v.toFixed(2)],
    ['shake', 'Shake', 0, 1, 0.05, v => v.toFixed(2)],
    ['shiver', 'Shiver', 0, 1, 0.05, v => v.toFixed(2)],
    ['pulse_intensity', 'Pulse intensity', 0, 1, 0.05, v => v.toFixed(2)],
    ['pulse_frequency_hz', 'Pulse frequency', 0.1, 4, 0.1, v => `${v.toFixed(1)} Hz`],
    ['glow', 'Glow', 0, 1, 0.05, v => v.toFixed(2)],
    ['dissolve', 'Dissolve', 0, 1, 0.05, v => v.toFixed(2)],
  ]],
  ['voice', 'Voice', [
    ['speech_speed', 'Speech speed', 0.5, 2, 0.05, v => `${v.toFixed(2)}×`],
    ['volume', 'Volume', 0, 1, 0.05, v => `${Math.round(v * 100)}%`],
    ['pause_ms', 'Pause between segments', 0, 2000, 50, v => `${Math.round(v)} ms`],
  ]],
];

export default function AppearanceMotion({ profileId }) {
  const [config, setConfig] = useState(null);
  const [skins, setSkins] = useState([]);
  const [activeSkinId, setActiveSkinId] = useState(null);
  const [editingSkin, setEditingSkin] = useState(null);
  const [newSkinName, setNewSkinName] = useState('');
  const [skinFile, setSkinFile] = useState(null);
  const [uploadingSkin, setUploadingSkin] = useState(false);
  const [motionState, setMotionState] = useState('idle');
  const [saved, setSaved] = useState(false);
  const [desktop, setDesktop] = useState(null);
  const [desktopRevision, setDesktopRevision] = useState(null);
  const [desktopError, setDesktopError] = useState('');
  const [desktopNotice, setDesktopNotice] = useState('');
  // Unsaved size edits. While true, the background refresh leaves the sliders alone.
  const [desktopDirty, setDesktopDirty] = useState(false);
  const desktopDirtyRef = useRef(false);
  function markDesktopDirty(value) { desktopDirtyRef.current = value; setDesktopDirty(value); }
  function editDesktop(patch) { setDesktop(current => ({ ...current, ...patch })); markDesktopDirty(true); }
  // Saved presentation from the runtime (activation, restore, upload, save) replaces the sliders and clears unsaved state.
  function applyPresentation(presentation) {
    if (!presentation) return;
    setDesktop(presentation.value); setDesktopRevision(presentation.entry_id); markDesktopDirty(false);
  }
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!profileId) return;
    load(); loadDesktop();
    // Background refresh picks up changes made elsewhere (the Orb, another window). It never
    // replaces unsaved slider edits and does not flash the loading state.
    const interval = setInterval(() => {
      load({ background: true });
      if (!desktopDirtyRef.current) loadDesktop({ background: true });
    }, 2000);
    return () => clearInterval(interval);
  }, [profileId]);

  async function loadDesktop({ background = false } = {}) {
    try {
      const result = await appearance.desktopPreferences();
      if (background && desktopDirtyRef.current) return;  // an edit started while the request was in flight
      setDesktop(result.value); setDesktopRevision(result.entry_id); setDesktopError('');
      markDesktopDirty(false);
    } catch { setDesktopError('Presentation preferences unavailable. Check the Communication runtime and Vault.'); }
  }

  function editMixer(group, key, value) {
    setDesktop(current => ({ ...current, expression: { ...current.expression,
      [group]: { ...(current.expression?.[group] || {}), [key]: value } } }));
    markDesktopDirty(true);
  }

  function describeApplied(result) {
    const applied = result?.applied || {};
    return applied.movement === 'applied' ? 'Saved in AIMS and applied: the Orb uses it now.'
      : `Saved in AIMS. Movement will apply when the Motion runtime is reachable (${applied.reason || 'not reachable'}); expression and voice apply on the Orb within seconds.`;
  }

  async function resetMixer() {
    setDesktopNotice(''); setDesktopError('');
    try {
      const { expression, ...plain } = desktop;
      const result = await appearance.saveDesktopPreferences(profileId, plain, desktopRevision);
      applyPresentation(result);
      setDesktopNotice(`Expression Mixer reset to defaults. ${describeApplied(result)}`);
    } catch { setDesktopError('Could not reset. Check Communication and Vault, then reload before retrying.'); }
  }

  async function saveDesktop() {
    setDesktopNotice(''); setDesktopError('');
    if (!(desktop.minimum_diameter <= desktop.standard_diameter && desktop.standard_diameter <= desktop.maximum_diameter)) {
      setDesktopError('Minimum must be no larger than standard, and standard no larger than maximum.'); return;
    }
    try {
      const result=await appearance.saveDesktopPreferences(profileId, desktop, desktopRevision);
      applyPresentation(result);
      setDesktopNotice(describeApplied(result));
    } catch { setDesktopError('Could not save. Check Communication and Vault, then reload before retrying in case another edit was saved.'); }
  }

  async function load({ background = false } = {}) {
    if (!background) { setLoading(true); setError(''); }
    try { const data = await appearance.get(profileId); setConfig(data); setActiveSkinId(data.active_skin_id); setSkins(data.skins || []); setMotionState(data.motion_preview_state || 'idle'); if (background) setError(''); }
    catch (reason) { setError(String(reason)); }
    finally { if (!background) setLoading(false); }
  }

  // Every action reports its failure on the page instead of failing silently.
  async function attempt(label, action) {
    setError('');
    try { return await action(); }
    catch (reason) { setError(`${label} failed: ${String(reason)}`); return undefined; }
  }

  async function saveAppearance(patch) {
    if (!config || !profileId) return;
    const updated = { ...config, ...patch };
    await attempt('Saving appearance', async () => {
      await appearance.update(profileId, updated);
      setConfig(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    });
  }

  async function activateSkin(skinId) {
    await attempt('Activating skin', async () => {
      const activation = await appearance.activateSkin(profileId, skinId);
      setActiveSkinId(skinId);
      applyPresentation(activation.presentation);
      await load();
    });
  }

  async function restoreFactory() {
    await attempt('Restoring factory appearance', async () => {
      const restored = await appearance.restoreFactory(profileId);
      applyPresentation(restored.presentation);
      await load();
    });
  }

  async function createSkin() {
    if (!newSkinName.trim()) return;
    const skin = {
      name: newSkinName,
      base_color: '#7c3aed',
      secondary_color: '#a78bfa',
      shell_type: 'sphere',
      lighting: {
        ambient: '#1a1a2e',
        glow_color: '#7c3aed',
        glow_intensity: 0.6,
        rim_light: '#a78bfa',
        rim_intensity: 0.3,
      },
      size_scale: 1.0,
      decals: [],
    };
    await attempt('Creating skin', async () => {
      await appearance.createSkin(profileId, skin);
      setNewSkinName('');
      await load();
    });
  }

  async function uploadAndActivateSkin() {
    if (!skinFile || uploadingSkin) return;
    const requestedName = newSkinName.trim() || skinFile.name.replace(/\.[^.]+$/, '') || 'Uploaded ORBS skin';
    setUploadingSkin(true); setError(''); setDesktopError(''); setDesktopNotice('');
    try {
      const created = await appearance.uploadSkin(profileId, requestedName, skinFile);
      const fresh = await appearance.get(profileId);
      setConfig(fresh); setSkins(fresh.skins || []); setActiveSkinId(created.skin_id);
      const activation = await appearance.activateSkin(profileId, created.skin_id);
      applyPresentation(activation.presentation);
      setNewSkinName(''); setSkinFile(null);
      setDesktopNotice('Skin saved and synchronized to the launched Orb, docked Orb, and preview.');
    } catch (reason) {
      setError(String(reason));
    } finally {
      setUploadingSkin(false);
    }
  }

  async function updateSkin(skinId, patch) {
    const skin = skins.find(s => s.id === skinId);
    if (!skin) return;
    const updated = { ...skin, ...patch };
    await attempt('Saving skin', async () => {
      await appearance.updateSkin(profileId, skinId, updated);
      setSkins(current => current.map(s => s.id === skinId ? updated : s));
      if (activeSkinId === skinId) setConfig(current => ({ ...current, active_skin_id: skinId }));
    });
  }

  async function setMotionPreview(state) {
    await attempt('Setting motion preview', async () => {
      await appearance.setMotionPreview(profileId, state);
      setMotionState(state);
    });
  }

  const activeSkin = skins.find(s => s.id === activeSkinId) || skins[0];
  const activeOrbImage = (['cali-launch', 'cali-cybernetic', 'orbs-energy-core'].includes(activeSkin?.texture_url) || activeSkin?.id === 'orbot-red-blue' || activeSkin?.id === 'orbs-energy-core') ? caliOrbImage : (activeSkin?.texture_url || caliOrbImage);
  const skinImage = skin => (skin.texture_url?.startsWith('data:') || skin.texture_url?.startsWith('http'))
    ? skin.texture_url
    : caliOrbImage;

  const motionStates = [
    { id: 'idle', label: 'Idle', desc: 'Waiting state' },
    { id: 'listening', label: 'Listening', desc: 'Receiving input' },
    { id: 'thinking', label: 'Thinking', desc: 'Processing' },
    { id: 'speaking', label: 'Speaking', desc: 'Delivering response' },
    { id: 'pointer', label: 'Pointer', desc: 'Guiding to target' },
    { id: 'success', label: 'Success', desc: 'Action completed' },
    { id: 'warning', label: 'Warning', desc: 'Attention needed' },
    { id: 'failure', label: 'Failure', desc: 'Error state' },
  ];


  return (
    <div className="p-6" style={{ maxWidth: 1200 }}>
      <div className="flex justify-between items-center mb-6">
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 600, marginBottom: 4 }}>Appearance & Motion</h1>
          <p className="text-secondary">Skin editor, motion preview, and visual doctrine.</p>
        </div>
        {saved && (
          <span className="badge badge-healthy flex items-center gap-1">
            <CheckCircle size={12} /> Saved
          </span>
        )}
      </div>
      <PanelStatus hasData={Boolean(config)} loading={loading} error={error}>{null}</PanelStatus>

      <section className="card mb-4">
        <h2 className="card-title">Desktop Orb size</h2>
        <p className="text-xs text-muted">These are owner preferences for the running desktop Orb. Thinking and speaking can temporarily enlarge it.</p>
        {desktopError && <p role="alert">{desktopError}</p>}
        {desktopNotice && <p role="status">{desktopNotice}</p>}
        {desktop && <div className="flex flex-col gap-3">
          {desktop.profile_id && desktop.profile_id !== profileId && <p className="text-xs text-muted">These are the currently active desktop settings from another profile. Saving associates them with this profile.</p>}
          {[['standard_diameter','Standard size'],['minimum_diameter','Minimum size'],['maximum_diameter','Maximum size']].map(([key,label]) => <label key={key}>{label}: {desktop[key]} px <input type="range" min="65" max="180" value={desktop[key]} onChange={e=>editDesktop({[key]:Number(e.target.value)})}/></label>)}
          <label><input type="checkbox" checked={desktop.auto_resize} onChange={e=>editDesktop({auto_resize:e.target.checked})}/> Automatic resizing</label>
          <label>Resize smoothness: {desktop.resize_smoothness.toFixed(1)} <input type="range" min="0" max="1" step="0.1" value={desktop.resize_smoothness} onChange={e=>editDesktop({resize_smoothness:Number(e.target.value)})}/></label>
          <div><button className="btn btn-primary" onClick={saveDesktop}>Save desktop settings</button> <button className="btn btn-ghost" onClick={() => loadDesktop()}>{desktopDirty ? 'Discard changes' : 'Reload saved settings'}</button>{desktopDirty && <span className="text-xs text-warning" style={{ marginLeft: 8 }}>Unsaved changes</span>}</div>
        </div>}
      </section>
      <section className="card mb-4" aria-label="Expression Mixer">
        <h2 className="card-title">Expression Mixer</h2>
        <p className="text-xs text-muted">How CALI moves, looks and sounds on the desktop. Saved in AIMS with the desktop settings; Reset restores every default.</p>
        {desktop?.expression && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 16 }}>
          {MIXER.map(([group, title, controls]) => <div key={group} className="flex flex-col gap-2">
            <div className="text-sm font-medium">{title}</div>
            {controls.map(([key, label, min, max, step, show]) => {
              const value = Number(desktop.expression?.[group]?.[key] ?? min);
              return <label key={key} className="text-xs">{label}: <strong>{show(value)}</strong>
                <input type="range" min={min} max={max} step={step} value={value} aria-label={label}
                  onChange={e => editMixer(group, key, Number(e.target.value))} style={{ width: '100%' }} /></label>;
            })}
          </div>)}
        </div>}
        {desktop && !desktop.expression && <p className="text-xs text-muted">The Communication runtime did not report Expression Mixer settings.</p>}
        <div style={{ marginTop: 10 }}><button className="btn btn-primary" onClick={saveDesktop} disabled={!desktop}>Save</button> <button className="btn btn-ghost" onClick={resetMixer} disabled={!desktop}>Reset to defaults</button>{desktopDirty && <span className="text-xs text-warning" style={{ marginLeft: 8 }}>Unsaved changes</span>}</div>
      </section>
      <p className="text-xs text-muted">The preview uses the same Orb artwork shown in the Docking Bay. Motion controls preview state only; the desktop Orb uses this fixed 2D artwork.</p>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        {/* Left column: Live ORB Preview + Skin Gallery */}
        <div className="flex flex-col gap-4">
          {/* Live ORB Preview */}
          <div className="card" style={{ minHeight: 300, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
            <div className="card-title" style={{ position: 'absolute', top: 16, left: 16 }}>Orb image preview</div>

            {/* ORB render */}
            <div className={`orb-preview-stage motion-${motionState}`} style={{
              width: 140,
              height: 140,
              borderRadius: '50%',
              boxShadow: `0 0 ${40 * (activeSkin?.lighting?.glow_intensity || 0.6)}px ${activeSkin?.lighting?.glow_color || '#7c3aed'}`,
              overflow: 'hidden',
              transform: `scale(${activeSkin?.size_scale || 1})`,
              transition: 'all 0.5s ease',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
              <img className="orb-preview-base" src={activeOrbImage} alt="Orbot Orb" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              <img className="orb-preview-core" src={activeOrbImage} alt="" />
            </div>

            <div className="text-xs text-muted mt-4" style={{ textTransform: 'capitalize' }}>
              {activeSkin?.name} &bull; {motionState}
            </div>
          </div>

          {/* Skin Gallery */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">Skin Gallery</div>
              <button className="btn btn-ghost text-xs" onClick={restoreFactory}>
                <RotateCcw size={12} /> Factory
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 12 }}>
              {skins.map(skin => (
                <button
                  key={skin.id}
                  onClick={() => activateSkin(skin.id)}
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    border: `2px solid ${activeSkinId === skin.id ? 'var(--color-accent)' : 'var(--color-border)'}`,
                    background: activeSkinId === skin.id ? 'rgba(124,58,237,0.1)' : 'var(--color-surface-raised)',
                    cursor: 'pointer',
                    textAlign: 'center',
                  }}
                >
                  <div style={{
                    width: 40,
                    height: 40,
                    borderRadius: '50%',
                    backgroundImage: `url("${skinImage(skin)}")`,
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                    margin: '0 auto 8px',
                    boxShadow: `0 0 12px ${skin.lighting?.glow_color || skin.base_color}`,
                  }} />
                  <div className="text-xs font-medium">{skin.name}</div>
                  {skin.is_factory && <span className="badge badge-locked mt-1" style={{ fontSize: 9 }}>Factory</span>}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <input 
                className="input text-sm" 
                placeholder="New skin name..."
                value={newSkinName}
                onChange={e => setNewSkinName(e.target.value)}
              />
              <button className="btn btn-primary text-xs" onClick={createSkin}>
                <Palette size={12} /> Create
              </button>
            </div>
            <div className="flex flex-col gap-2 mt-3" style={{ borderTop: '1px solid var(--color-border)', paddingTop: 12 }}>
              <label className="text-xs text-muted">Insert image skin (PNG, JPEG, or WebP; up to 4 MB)</label>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={event => {
                  const selected = event.target.files?.[0] || null;
                  setSkinFile(selected);
                  if (selected && !newSkinName.trim()) setNewSkinName(selected.name.replace(/\.[^.]+$/, ''));
                }}
              />
              <button className="btn btn-secondary text-xs" disabled={!skinFile || uploadingSkin} onClick={uploadAndActivateSkin}>
                <Upload size={12} /> {uploadingSkin ? 'Saving skin…' : 'Insert image and use everywhere'}
              </button>
              <span className="text-xs text-muted">One upload updates all three Orb surfaces through the shared AIMS presentation setting.</span>
            </div>
          </div>
        </div>

        {/* Right column: Skin Editor + Motion Preview */}
        <div className="flex flex-col gap-4">
          {/* Skin Editor */}
          {activeSkin && !activeSkin.is_factory && (
            <div className="card">
              <div className="card-title mb-4">Edit Skin: {activeSkin.name}</div>

              <div className="flex flex-col gap-3">
                <div>
                  <label className="text-xs text-muted">Base Color</label>
                  <div className="flex gap-2 items-center">
                    <input 
                      type="color" 
                      value={activeSkin.base_color}
                      onChange={e => updateSkin(activeSkin.id, { base_color: e.target.value })}
                      style={{ width: 40, height: 32, border: 'none', borderRadius: 6, cursor: 'pointer' }}
                    />
                    <span className="text-sm">{activeSkin.base_color}</span>
                  </div>
                </div>

                <div>
                  <label className="text-xs text-muted">Secondary Color</label>
                  <div className="flex gap-2 items-center">
                    <input 
                      type="color" 
                      value={activeSkin.secondary_color}
                      onChange={e => updateSkin(activeSkin.id, { secondary_color: e.target.value })}
                      style={{ width: 40, height: 32, border: 'none', borderRadius: 6, cursor: 'pointer' }}
                    />
                    <span className="text-sm">{activeSkin.secondary_color}</span>
                  </div>
                </div>

                <div>
                  <label className="text-xs text-muted">Size Scale</label>
                  <input 
                    type="range" min={0.5} max={3} step={0.1}
                    value={activeSkin.size_scale}
                    onChange={e => updateSkin(activeSkin.id, { size_scale: parseFloat(e.target.value) })}
                  />
                  <span className="text-xs text-muted">{activeSkin.size_scale}x</span>
                </div>

                <div>
                  <label className="text-xs text-muted">Glow Color</label>
                  <div className="flex gap-2 items-center">
                    <input 
                      type="color" 
                      value={activeSkin.lighting?.glow_color || '#7c3aed'}
                      onChange={e => updateSkin(activeSkin.id, { lighting: { ...activeSkin.lighting, glow_color: e.target.value } })}
                      style={{ width: 40, height: 32, border: 'none', borderRadius: 6, cursor: 'pointer' }}
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs text-muted">Glow Intensity</label>
                  <input 
                    type="range" min={0} max={1} step={0.1}
                    value={activeSkin.lighting?.glow_intensity || 0.6}
                    onChange={e => updateSkin(activeSkin.id, { lighting: { ...activeSkin.lighting, glow_intensity: parseFloat(e.target.value) } })}
                  />
                </div>

                <div>
                  <label className="text-xs text-muted">Rim Light</label>
                  <div className="flex gap-2 items-center">
                    <input 
                      type="color" 
                      value={activeSkin.lighting?.rim_light || '#a78bfa'}
                      onChange={e => updateSkin(activeSkin.id, { lighting: { ...activeSkin.lighting, rim_light: e.target.value } })}
                      style={{ width: 40, height: 32, border: 'none', borderRadius: 6, cursor: 'pointer' }}
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs text-muted">Rim Intensity</label>
                  <input 
                    type="range" min={0} max={1} step={0.1}
                    value={activeSkin.lighting?.rim_intensity || 0.3}
                    onChange={e => updateSkin(activeSkin.id, { lighting: { ...activeSkin.lighting, rim_intensity: parseFloat(e.target.value) } })}
                  />
                </div>

                <div>
                  <label className="text-xs text-muted">Texture Scale</label>
                  <input 
                    type="range" min={0.1} max={5} step={0.1}
                    value={activeSkin.texture_scale || 1}
                    onChange={e => updateSkin(activeSkin.id, { texture_scale: parseFloat(e.target.value) })}
                  />
                </div>
              </div>
            </div>
          )}

          {activeSkin?.is_factory && (
            <div className="card">
              <div className="flex items-center gap-3 p-3 rounded-md" style={{ background: 'var(--color-surface-raised)' }}>
                <Lock size={16} className="text-accent" />
                <div>
                  <div className="text-sm font-medium">Factory Skin</div>
                  <div className="text-xs text-muted">Immutable fallback — cannot be edited. Create a new skin to customize.</div>
                </div>
              </div>
            </div>
          )}

          {/* Motion Preview */}
          <div className="card">
            <div className="card-title mb-4">Motion Preview</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
              {motionStates.map(state => (
                <button
                  key={state.id}
                  onClick={() => setMotionPreview(state.id)}
                  className="btn text-xs"
                  style={{
                    padding: '8px 4px',
                    background: motionState === state.id ? 'var(--color-accent)' : undefined,
                    color: motionState === state.id ? 'white' : undefined,
                  }}
                >
                  <div className="font-medium">{state.label}</div>
                  <div className="text-xs opacity-70">{state.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Speed Doctrine */}
          <div className="card">
            <div className="card-title mb-4">Speed Doctrine</div>
            <div className="flex flex-col gap-2">
              {[
                { name: 'glide', desc: 'Default smooth motion. Used always unless visitor signals urgency or runtime failure.' },
                { name: 'brisk', desc: 'Faster motion. Only on explicit visitor urgency signal.' },
                { name: 'urgent', desc: 'Rapid motion. Only on genuine runtime failure requiring attention.' },
              ].map(d => (
                <div key={d.name} className="flex items-center gap-3 p-3 rounded-md" style={{ background: 'var(--color-surface-raised)' }}>
                  <Lock size={14} className="text-accent" />
                  <div>
                    <div className="text-sm font-medium" style={{ textTransform: 'capitalize' }}>{d.name}</div>
                    <div className="text-xs text-muted">{d.desc}</div>
                  </div>
                  <span className="badge badge-locked" style={{ marginLeft: 'auto' }}>Doctrine</span>
                </div>
              ))}
            </div>
          </div>

        </div>
      </div>

      <style>{`
        .orb-preview-stage { position: relative; }
        .orb-preview-core { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; clip-path: ellipse(38% 38% at center); opacity: 0; pointer-events: none; }
        .orb-preview-stage.motion-thinking .orb-preview-core { opacity: .75; animation: energySwirl 2.8s ease-in-out infinite; }
        .orb-preview-stage.motion-speaking .orb-preview-core { opacity: .55; animation: energyPulse .65s ease-in-out infinite alternate; }
        @keyframes energySwirl { 0%,100% { transform: rotate(-8deg) scale(.96); filter: saturate(1); } 50% { transform: rotate(8deg) scale(1.08); filter: saturate(1.5) hue-rotate(18deg); } }
        @keyframes energyPulse { from { transform: scale(.96); filter: brightness(1) saturate(1); } to { transform: scale(1.08); filter: brightness(1.35) saturate(1.4); } }
        @keyframes pulse {
          0%, 100% { transform: scale(1); opacity: 1; }
          50% { transform: scale(1.05); opacity: 0.8; }
        }
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}
