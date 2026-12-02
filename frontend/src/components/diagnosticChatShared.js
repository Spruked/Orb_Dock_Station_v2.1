// Shared by the Diagnostics page and the detachable diagnostic chat.
export const LIVE_POLL_MS = 1500;
// What happened to the spoken side of a reply, as the runtime recorded it.
export const PLAYBACK_LABEL = {
  pending: 'Waiting to be spoken', played: 'Spoken by the Orb', by_requester: 'Spoken',
  interrupted: 'Spoken, interrupted', cancelled: 'Not spoken (reply cancelled)',
  not_spoken_voice_paused: 'Not spoken (voice paused)', failed: 'Not spoken (playback failed)',
  expired: 'Not spoken (no Orb played it in time)', no_audio: 'Not spoken (no audio produced)',
};

export function timestampFor(item) {
  return item?.at || item?.created_at || item?.timestamp || item?.captured_at || '';
}

export function formatDate(value, fallback = 'Time unavailable') {
  const parsed = Date.parse(value || '');
  return Number.isNaN(parsed) ? fallback : new Date(parsed).toLocaleString();
}

export function formatTime(value, fallback = 'Time unavailable') {
  const parsed = Date.parse(value || '');
  return Number.isNaN(parsed) ? fallback : new Date(parsed).toLocaleTimeString();
}

export function normalizeMessage(item) {
  return { ...item, role: item.actor || item.role, at: timestampFor(item) };
}

export async function writeClipboard(text) {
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

