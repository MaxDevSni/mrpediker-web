// Mr. Pediker – odesílání oznámení (Web Push) do administrace.
// Volá ji jen databáze (trigger nové rezervace a ranní plán) s tajným klíčem v hlavičce.
// Šifrování podle RFC 8291 (aes128gcm) a podpis VAPID (RFC 8292) – jen WebCrypto, bez knihoven.
//
// Tajné proměnné funkce (Edge Functions → Secrets):
//   NOTIFY_SECRET  – stejná hodnota jako v tabulce private.cfg (klíč notify_secret)
//   VAPID_JWK      – soukromý klíč VAPID ve formátu JWK (JSON)
//   VAPID_SUBJECT  – kontakt, např. mailto:info@better-you.cz

const te = new TextEncoder();

function b64u(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function ub64(s: string): Uint8Array {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}

export async function encrypt(payload: string, p256dh: string, auth: string): Promise<Uint8Array> {
  const uaPub = ub64(p256dh), authSecret = ub64(auth);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(te.encode('WebPush: info\0'), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(te.encode(payload), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return concat(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}

export async function vapidHeader(endpoint: string, jwk: JsonWebKey, subject: string): Promise<string> {
  const aud = new URL(endpoint).origin;
  const head = b64u(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(te.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: jwk.d, x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(head + '.' + body));
  const pub = concat(new Uint8Array([4]), ub64(jwk.x as string), ub64(jwk.y as string));
  return 'vapid t=' + head + '.' + body + '.' + b64u(sig) + ', k=' + b64u(pub);
}

type Msg = { endpoint: string; p256dh: string; auth: string; payload: Record<string, unknown> };

async function sendOne(m: Msg, jwk: JsonWebKey, subject: string): Promise<{ endpoint: string; status: number }> {
  try {
    const body = await encrypt(JSON.stringify(m.payload), m.p256dh, m.auth);
    const res = await fetch(m.endpoint, {
      method: 'POST',
      headers: { Authorization: await vapidHeader(m.endpoint, jwk, subject), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
      body,
    });
    return { endpoint: m.endpoint, status: res.status };
  } catch (_e) {
    return { endpoint: m.endpoint, status: 0 };
  }
}

if (typeof Deno !== 'undefined') {
  Deno.serve(async (req: Request) => {
    if (req.method !== 'POST') return new Response('ok');
    const secret = Deno.env.get('NOTIFY_SECRET');
    if (!secret || req.headers.get('x-notify-secret') !== secret) return new Response('forbidden', { status: 403 });
    const jwk = JSON.parse(Deno.env.get('VAPID_JWK') || '{}');
    const subject = Deno.env.get('VAPID_SUBJECT') || 'mailto:info@better-you.cz';
    const { messages } = await req.json() as { messages: Msg[] };
    const results = await Promise.all((messages || []).map((m) => sendOne(m, jwk, subject)));
    return new Response(JSON.stringify({ results }), { headers: { 'Content-Type': 'application/json' } });
  });
}
