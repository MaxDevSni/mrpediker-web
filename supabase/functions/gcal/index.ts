// Mr. Pediker – zápis termínů z adminu do Google Kalendáře Míry.
// Volá ji jen databáze (trigger na tabulce appointments) s tajným klíčem v hlavičce.
// Přihlášení přes servisní účet Google (JWT RS256 → access token), jen WebCrypto, bez knihoven.
// Míra musí svůj kalendář nasdílet e-mailu servisního účtu s právem „Provádět změny událostí“.
//
// Tajné proměnné funkce (Edge Functions → Secrets):
//   NOTIFY_SECRET – stejná hodnota jako v private.cfg (notify_secret)
//   GCAL_SA       – JSON klíč servisního účtu Google (celý soubor)
// Obousměrně: režim „pull“ načte Mírovy vlastní události (lékař, volno…) a uloží je jako obsazené časy
// přes RPC gcal_set_busy (klíč SUPABASE_SECRET_KEYS / SUPABASE_SERVICE_ROLE_KEY dodává Supabase sám).

const te = new TextEncoder();
const TZ = 'Europe/Prague';

function b64u(b: Uint8Array | ArrayBuffer): string {
  const a = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = '';
  for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function pemToDer(pem: string): Uint8Array {
  const b = atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

export async function signJwt(sa: { client_email: string; private_key: string }, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const head = b64u(te.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = b64u(te.encode(JSON.stringify({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/calendar.events',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  })));
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, te.encode(head + '.' + claims));
  return head + '.' + claims + '.' + b64u(sig);
}

let cached: { token: string; exp: number } | null = null;
async function accessToken(sa: { client_email: string; private_key: string }): Promise<string> {
  if (cached && cached.exp > Date.now() + 60000) return cached.token;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + (await signJwt(sa)),
  });
  const j = await res.json();
  if (!res.ok) throw new Error('token ' + res.status + ' ' + JSON.stringify(j));
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return cached.token;
}

export type Appt = {
  id: string; date: string; time: string; dur: number; status: string; service: string; price: number;
  note?: string | null; source?: string; client_name?: string | null; client_tel?: string | null;
};

// ID události v Google: povolené znaky a–v a 0–9 → UUID bez pomlček vyhovuje.
export function eventId(id: string): string { return 'mp' + id.replace(/-/g, '').toLowerCase(); }

function addMin(date: string, time: string, min: number): string {
  const [h, m] = time.slice(0, 5).split(':').map(Number);
  const t = h * 60 + m + min, d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + Math.floor(t / 1440));
  const r = ((t % 1440) + 1440) % 1440;
  return d.toISOString().slice(0, 10) + 'T' + String(Math.floor(r / 60)).padStart(2, '0') + ':' + String(r % 60).padStart(2, '0') + ':00';
}

export function toEvent(a: Appt) {
  const wait = a.status === 'ceka', done = a.status === 'hotovo';
  const who = a.client_name || 'Klient';
  const lines = [
    'Služba: ' + a.service + (a.price ? ' · ' + a.price + ' Kč' : ''),
    a.client_tel ? 'Telefon: ' + a.client_tel : '',
    a.note ? 'Poznámka: ' + a.note : '',
    wait ? 'Stav: ČEKÁ NA POTVRZENÍ (rezervace z webu)' : done ? 'Stav: hotovo' : 'Stav: potvrzeno',
  ].filter(Boolean);
  lines.push('', 'Upravit v adminu: https://mrpediker.cz/admin/');
  return {
    id: eventId(a.id),
    summary: (wait ? '⏳ ' : '💈 ') + who + ' – ' + a.service,
    description: lines.join('\n'),
    location: 'Pospíšilova 311/10, 500 03 Hradec Králové',
    start: { dateTime: addMin(a.date, a.time, 0), timeZone: TZ },
    end: { dateTime: addMin(a.date, a.time, a.dur || 60), timeZone: TZ },
    colorId: wait ? '5' : done ? '8' : '6', // žlutá = čeká, šedá = hotovo, oranžová = potvrzeno
    status: 'confirmed',
    reminders: { useDefault: true },
  };
}

const API = 'https://www.googleapis.com/calendar/v3/calendars/';

export async function syncOne(cal: string, op: string, a: Appt, token: string): Promise<string> {
  const base = API + encodeURIComponent(cal) + '/events';
  const h = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const gone = op === 'DELETE' || a.status === 'zruseno' || a.status === 'neprisel';
  if (gone) {
    const r = await fetch(base + '/' + eventId(a.id), { method: 'DELETE', headers: h });
    return 'delete ' + r.status;
  }
  const ev = toEvent(a);
  let r = await fetch(base + '/' + ev.id, { method: 'PUT', headers: h, body: JSON.stringify(ev) });
  if (r.status === 404) r = await fetch(base, { method: 'POST', headers: h, body: JSON.stringify(ev) });
  const txt = r.ok ? '' : ' ' + (await r.text()).slice(0, 200);
  return 'upsert ' + r.status + txt;
}

export type Busy = { id: string; starts: string; ends: string; all_day: boolean; summary: string };

// Vlastní události Míry na 60 dní dopředu (bez událostí z adminu a bez těch označených „volný“).
export async function pullBusy(cal: string, token: string, now = new Date()): Promise<Busy[]> {
  const out: Busy[] = [];
  let page = '';
  const tMin = new Date(now.getTime() - 86400000).toISOString(), tMax = new Date(now.getTime() + 62 * 86400000).toISOString();
  do {
    const u = API + encodeURIComponent(cal) + '/events?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=' + encodeURIComponent(tMin) + '&timeMax=' + encodeURIComponent(tMax) + (page ? '&pageToken=' + page : '');
    const r = await fetch(u, { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) throw new Error('list ' + r.status + ' ' + (await r.text()).slice(0, 200));
    const j = await r.json();
    for (const e of j.items || []) {
      if (!e.id || e.id.startsWith('mp') || e.status === 'cancelled' || e.transparency === 'transparent') continue;
      const allDay = !!(e.start && e.start.date);
      // celodenní: data jsou v místním čase (konec exkluzivně)
      const starts = allDay ? e.start.date + 'T00:00:00' : e.start.dateTime;
      const ends = allDay ? e.end.date + 'T00:00:00' : e.end.dateTime;
      out.push({ id: e.id, starts, ends, all_day: allDay, summary: String(e.summary || 'Obsazeno').slice(0, 120) });
    }
    page = j.nextPageToken || '';
  } while (page);
  return out;
}

function serviceKey(): string {
  try {
    const k = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
    const v = Object.values(k)[0];
    if (typeof v === 'string' && v) return v;
  } catch (_e) { /* ignorovat */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
}

if (typeof Deno !== 'undefined') {
  Deno.serve(async (req: Request) => {
    if (req.method !== 'POST') return new Response('ok');
    const secret = Deno.env.get('NOTIFY_SECRET');
    if (!secret || req.headers.get('x-notify-secret') !== secret) return new Response('forbidden', { status: 403 });
    try {
      const sa = JSON.parse(Deno.env.get('GCAL_SA') || '{}');
      const { calendar, items, mode } = await req.json() as { calendar: string; mode?: string; items: { op: string; appt: Appt }[] };
      const token = await accessToken(sa);
      if (mode === 'pull') {
        const busy = await pullBusy(calendar, token);
        const key = serviceKey(), h: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
        if (key.startsWith('eyJ')) h.Authorization = 'Bearer ' + key;
        const r = await fetch(Deno.env.get('SUPABASE_URL') + '/rest/v1/rpc/gcal_set_busy', { method: 'POST', headers: h, body: JSON.stringify({ rows: busy }) });
        return new Response(JSON.stringify({ pulled: busy.length, saved: r.status, err: r.ok ? undefined : (await r.text()).slice(0, 200) }), { headers: { 'Content-Type': 'application/json' } });
      }
      const results: string[] = [];
      for (const it of items || []) results.push(await syncOne(calendar, it.op, it.appt, token));
      return new Response(JSON.stringify({ results }), { headers: { 'Content-Type': 'application/json' } });
    } catch (e) {
      return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
  });
}
