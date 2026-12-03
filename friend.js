// The friend's side of a setup link (7ris.net/friend#<id>.<key>): the server hands the sealed setup out once
// (claim_friend_link), the key in the # never leaves this page, and the authenticator gets a QR and the setup key.
import { SUPABASE } from './config.js';
import qrcodegen from './vendor/qrcodegen.js';

const bytes = (b64url) => Uint8Array.from(atob(b64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** "#<uuid>.<key>" → { id, key }, or null when a part is missing (checked before the claim burns the link). */
export function parse(hash) {
  const m = /^#([0-9a-f-]{36})\.([\w-]{22})$/i.exec(hash);
  return m ? { id: m[1], key: bytes(m[2]) } : null;
}

/** Opens Limits.kt friendBox: base64url of iv (12) then the AES-GCM sealed text. */
export async function openBox(box, key) {
  const all = bytes(box);
  const k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, k, all.slice(12)));
}

/** The box once, or null when it was already opened, expired or never existed. Throws when offline. */
async function claim(id) {
  const res = await fetch(`${SUPABASE.url}/rest/v1/rpc/claim_friend_link`, {
    method: 'POST',
    headers: { apikey: SUPABASE.anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ link: id }),
  });
  if (!res.ok) throw new Error(`claim ${res.status}`);
  return res.json();
}

function show(state) {
  for (const s of document.querySelectorAll('[data-state]')) s.hidden = s.dataset.state !== state;
}

function draw(text) {
  const qr = qrcodegen.QrCode.encodeText(text, qrcodegen.QrCode.Ecc.MEDIUM);
  const scale = 8, quiet = 4;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = (qr.size + quiet * 2) * scale;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#000';
  for (let y = 0; y < qr.size; y++)
    for (let x = 0; x < qr.size; x++) if (qr.getModule(x, y)) g.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
  // an <img>, not the canvas: iPhone's touch and hold finds the code only in an image
  document.querySelector('#qr').src = canvas.toDataURL('image/png');
  const secret = new URL(text.replace('otpauth://', 'https://')).searchParams.get('secret');
  document.querySelector('#key').textContent = secret.match(/.{1,4}/g).join(' ');
  // iPhone and iPad (which calls itself a Mac) add a code from a held image; elsewhere the key is the way in
  document.querySelector('#ios').hidden = !/iPhone|iPad|Mac/.test(navigator.userAgent) || navigator.maxTouchPoints < 2;
  document.querySelector('#copy').onclick = async (e) => {
    await navigator.clipboard.writeText(secret);
    e.target.textContent = 'Copied';
  };
  show('open');
}

async function reveal(link) {
  const kept = sessionStorage.getItem(`friend:${link.id}`);
  if (kept) return draw(kept);
  show('opening');
  let box;
  try {
    box = await claim(link.id);
  } catch {
    return show('offline');
  }
  if (!box) return show('used');
  let text;
  try {
    text = await openBox(box, link.key);
  } catch {
    return show('broken');
  }
  // a reload in this tab shows it again: the server copy is already gone
  sessionStorage.setItem(`friend:${link.id}`, text);
  draw(text);
}

if (typeof document !== 'undefined') {
  const link = parse(location.hash);
  if (!link) show('broken');
  else if (sessionStorage.getItem(`friend:${link.id}`)) reveal(link);
  else {
    show('ask');
    for (const b of document.querySelectorAll('.reveal')) b.onclick = () => reveal(link);
  }
}
