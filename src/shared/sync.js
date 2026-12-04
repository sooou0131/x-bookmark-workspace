// Phone sync through the viewer's Cloudflare Worker. The backup is encrypted
// in the browser (AES-GCM) before upload; the server only ever stores
// ciphertext under an ID derived from the secret, and never sees the secret.
import qrcode from "qrcode-generator";

export const SYNC_ORIGIN = "https://x-bookmark-viewer.toumorokosi0131.workers.dev";
const enc = new TextEncoder();
// In Firefox content scripts (Violentmonkey "content" mode) WebCrypto and
// Response return page-realm buffers; views on them are Xray-wrapped and
// methods such as subarray() throw "Permission denied to access property
// constructor". Copy every such result into script-owned memory first.
function local(buffer) {
  const view = new Uint8Array(buffer);
  const out = new Uint8Array(view.length);
  try { out.set(view); } catch { for (let i = 0; i < view.length; i++) out[i] = view[i]; }
  return out;
}
const hex = (buf) => Array.from(local(buf), (b) => b.toString(16).padStart(2, "0")).join("");
const b64 = (bytes) => { let s = ""; const u = local(bytes); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export function newSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export const validSecret = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{32}$/.test(value);
export const pairingLink = (secret) => `${SYNC_ORIGIN}/#sync=${secret}`;

/** id: where the ciphertext lives; token: proves the right to write it; key: AES key. */
export async function deriveSync(secret) {
  const digest = async (label) => crypto.subtle.digest("SHA-256", enc.encode(`xbw-sync:${label}:${secret}`));
  const [id, token, raw] = await Promise.all([digest("id"), digest("auth"), digest("key")]);
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  return { id: hex(id), token: hex(token), key };
}

async function gzip(bytes, mode) {
  if (typeof CompressionStream !== "function") return null;
  const stream = new Blob([bytes]).stream().pipeThrough(mode === "c" ? new CompressionStream("gzip") : new DecompressionStream("gzip"));
  return local(await new Response(stream).arrayBuffer());
}
export async function encryptBackup(backup, key) {
  const plain = enc.encode(JSON.stringify(backup));
  let body = plain, gz = false;
  try { const packed = await gzip(plain, "c"); if (packed) { body = packed; gz = true; } } catch { /* Send uncompressed. */ }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, body);
  return JSON.stringify({ v: 1, gz, iv: b64(iv), data: b64(data), at: Date.now() });
}
export async function decryptBackup(payload, key) {
  const box = typeof payload === "string" ? JSON.parse(payload) : payload;
  if (box?.v !== 1) throw new Error("同期データの形式が違います");
  let body;
  try { body = local(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, key, unb64(box.data))); }
  catch { throw new Error("同期データを復号できません。同期をやり直してください"); }
  if (box.gz) body = await gzip(body, "d");
  return { backup: JSON.parse(new TextDecoder().decode(body)), at: Number(box.at) || 0 };
}

/** QR code as an inline SVG string (dark modules on white, with quiet zone). */
export function qrSvg(text, size = 220) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), q = 4, total = n + q * 2;
  let path = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${c + q} ${r + q}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="同期用QRコード"><rect width="${total}" height="${total}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}
