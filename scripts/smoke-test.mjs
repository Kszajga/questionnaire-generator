// Végponttól végpontig teszt egy futó példány ellen.
// Használat: BASE=http://localhost:8787 ADMIN_PASSWORD=... node scripts/smoke-test.mjs
const BASE = process.env.BASE || 'http://localhost:8787';
const PW = process.env.ADMIN_PASSWORD || 'teszt-jelszo';
let cookie = '';
let failed = 0;

async function call(path, { method, body, headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method: method ?? (body !== undefined ? 'POST' : 'GET'),
    headers: { ...(body !== undefined || (method && method !== 'GET') ? { 'Content-Type': 'application/json' } : {}), cookie, ...headers },
    body: body !== undefined ? JSON.stringify(body) : method && method !== 'GET' ? '{}' : undefined,
  });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

function check(name, cond, extra) {
  if (cond) console.log('  ✓', name);
  else { failed++; console.log('  ✗', name, extra !== undefined ? JSON.stringify(extra) : ''); }
}

console.log('Belépés');
check('admin végpont belépés nélkül 401', (await call('/api/admin/questions')).status === 401);
check('hibás jelszó 401', (await call('/api/auth/login', { body: { password: 'rossz' } })).status === 401);
check('helyes jelszó', (await call('/api/auth/login', { body: { password: PW } })).status === 200);
check('me = admin', (await call('/api/auth/me')).data.admin === true);

console.log('Kérdések');
const q1 = (await call('/api/admin/questions', { body: { type: 'choice', text: 'Melyik a kedvenc tantárgyad?', options: ['Matek', 'Magyar', 'Tesi'] } })).data;
const q2 = (await call('/api/admin/questions', { body: { type: 'choice', text: 'Mit sportolsz?', options: ['Foci', 'Úszás', 'Kosár'], multiple: true } })).data;
const q3 = (await call('/api/admin/questions', { body: { type: 'scale', text: 'Mennyire érezted jól magad?', scale_min: 1, scale_max: 5, scale_min_label: 'Egyáltalán nem', scale_max_label: 'Nagyon' } })).data;
const q4 = (await call('/api/admin/questions', { body: { type: 'text', text: 'Egyéb megjegyzés' } })).data;
check('4 kérdés létrejött', q1.id && q2.id && q3.id && q4.id, [q1, q2, q3, q4]);
check('hibás kérdés elutasítva', (await call('/api/admin/questions', { body: { type: 'choice', text: 'x', options: ['egy'] } })).status === 400);

console.log('Kérdéssor');
const qn = (await call('/api/admin/questionnaires', {
  body: {
    title: 'Teszt kérdőív', description: 'Rövid teszt',
    tags: [{ key: 'tanév', value: '2026/27' }],
    items: [{ question_id: q1.id, required: true }, { question_id: q2.id }, { question_id: q3.id, required: true }, { question_id: q4.id }],
  },
})).data;
check('kérdéssor 4 kérdéssel', qn.items?.length === 4, qn);

console.log('Alkalom');
const s = (await call(`/api/admin/questionnaires/${qn.id}/sessions`, { body: { name: '7.b – teszt', pin: '4821', tags: [{ key: 'iskola', value: 'Petőfi' }, { key: 'osztály', value: '7.b' }] } })).data;
check('alkalom létrejött, kóddal', s.code && s.has_pin && s.status === 'open', s);
const s2 = (await call(`/api/admin/questionnaires/${qn.id}/sessions`, { body: { name: '8.a – később', opens_at: new Date(Date.now() + 86400000).toISOString(), tags: [{ key: 'osztály', value: '8.a' }] } })).data;
check('jövőbeli alkalom: not_yet', s2.status === 'not_yet', s2);

console.log('Kitöltés');
const dev1 = { 'X-Device-Token': '11111111-1111-4111-8111-111111111111' };
const dev2 = { 'X-Device-Token': '22222222-2222-4222-8222-222222222222' };
const meta = (await call(`/api/public/s/${s.code}`, { headers: dev1 })).data;
check('meta: PIN kell, nyitva', meta.requiresPin && meta.status === 'open' && !meta.alreadySubmitted, meta);
check('eszköztoken nélkül 400', (await call(`/api/public/s/${s.code}`)).status === 400);
check('hibás PIN 401', (await call(`/api/public/s/${s.code}/start`, { body: { pin: '0000' }, headers: dev1 })).status === 401);
const st = (await call(`/api/public/s/${s.code}/start`, { body: { pin: '4821' }, headers: dev1 })).data;
check('helyes PIN: kérdések + token', st.questions?.length === 4 && st.startToken, st);
const missing = await call(`/api/public/s/${s.code}/submit`, { body: { startToken: st.startToken, answers: { [q2.id]: [0] } }, headers: dev1 });
check('kötelező hiányzik: 422', missing.status === 422 && missing.data.fieldErrors?.[q1.id], missing.data);
const bad = await call(`/api/public/s/${s.code}/submit`, { body: { startToken: st.startToken, answers: { [q1.id]: [0, 1], [q3.id]: 9 } }, headers: dev1 });
check('érvénytelen értékek: 422', bad.status === 422, bad.data);
const ok = await call(`/api/public/s/${s.code}/submit`, { body: { startToken: st.startToken, answers: { [q1.id]: 1, [q2.id]: [0, 2], [q3.id]: 4, [q4.id]: 'Jó volt; "idézet"\núj sor' } }, headers: dev1 });
check('beküldés OK', ok.status === 200, ok.data);
check('második beküldés ugyanarról az eszközről: 409', (await call(`/api/public/s/${s.code}/submit`, { body: { startToken: st.startToken, answers: { [q1.id]: 0, [q3.id]: 1 } }, headers: dev1 })).status === 409);
check('meta: már beküldve', (await call(`/api/public/s/${s.code}`, { headers: dev1 })).data.alreadySubmitted === true);
check('start újra: 409', (await call(`/api/public/s/${s.code}/start`, { body: { pin: '4821' }, headers: dev1 })).status === 409);
check('más eszköz tokenje nem használható', (await call(`/api/public/s/${s.code}/submit`, { body: { startToken: st.startToken, answers: { [q1.id]: 0, [q3.id]: 1 } }, headers: dev2 })).status === 401);
const st2 = (await call(`/api/public/s/${s.code}/start`, { body: { pin: '4821' }, headers: dev2 })).data;
check('2. eszköz beküld', (await call(`/api/public/s/${s.code}/submit`, { body: { startToken: st2.startToken, answers: { [q1.id]: 0, [q3.id]: 2 } }, headers: dev2 })).status === 200);
check('még nem nyílt alkalom: start 403', (await call(`/api/public/s/${s2.code}/start`, { body: {}, headers: dev1 })).status === 403);

console.log('PIN-korlát');
const dev3 = { 'X-Device-Token': '33333333-3333-4333-8333-333333333333' };
for (let i = 0; i < 5; i++) await call(`/api/public/s/${s.code}/start`, { body: { pin: '9999' }, headers: dev3 });
check('6. próbálkozás: 429 (helyes PIN-nel is)', (await call(`/api/public/s/${s.code}/start`, { body: { pin: '4821' }, headers: dev3 })).status === 429);

console.log('Zárolás');
check('kérdéssor kérdései már nem módosíthatók', (await call(`/api/admin/questionnaires/${qn.id}`, { method: 'PUT', body: { title: 'X', items: [{ question_id: q1.id }] } })).status === 409);
check('cím viszont módosítható', (await call(`/api/admin/questionnaires/${qn.id}`, { method: 'PUT', body: { title: 'Teszt kérdőív (átnevezve)', tags: qn.tags } })).status === 200);
check('megválaszolt kérdés nem szerkeszthető', (await call(`/api/admin/questions/${q1.id}`, { method: 'PUT', body: { type: 'text', text: 'x' } })).status === 409);
check('alkalom kitöltéssel nem törölhető', (await call(`/api/admin/sessions/${s.id}`, { method: 'DELETE' })).status === 409);

console.log('Keresés, összesítés, export');
const byTag = (await call(`/api/admin/sessions?tag=${encodeURIComponent('osztály=7.b')}`)).data;
check('címkés keresés: 1 alkalom', byTag.length === 1 && byTag[0].id === s.id, byTag);
const byQTag = (await call(`/api/admin/sessions?tag=${encodeURIComponent('tanév=2026/27')}`)).data;
check('kérdéssor címkéjére is talál: 2 alkalom', byQTag.length === 2, byQTag.length);
const sum = (await call(`/api/admin/summary?session_id=${s.id}`)).data;
const sq1 = sum.questions.find((x) => x.id === q1.id), sq2 = sum.questions.find((x) => x.id === q2.id), sq3 = sum.questions.find((x) => x.id === q3.id);
check('összesítés: 2 kitöltés', sum.response_count === 2, sum.response_count);
check('egyválasztós számok', JSON.stringify(sq1.counts) === '[1,1,0]', sq1.counts);
check('többválasztós: 1 válaszadó, Foci+Kosár', sq2.answered === 1 && JSON.stringify(sq2.counts) === '[1,0,1]', sq2);
check('skála átlag 3', sq3.average === 3, sq3.average);
const csv = await call(`/api/admin/export.csv?session_id=${s.id}`);
const raw = new Uint8Array(await (await fetch(`${BASE}/api/admin/export.csv?session_id=${s.id}`, { headers: { cookie } })).arrayBuffer());
check('CSV: UTF-8 BOM', raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf, [...raw.slice(0, 3)]);
check('CSV: fejléc + 2 sor', csv.status === 200 && csv.data.trim().split('\r\n').length === 3, csv.data);
check('CSV: többválasztós összefűzve, idézőjel escape', csv.data.includes('Foci; Kosár') && csv.data.includes('""idézet""'));
console.log(csv.data);

console.log('Kilépés');
await call('/api/auth/logout', { method: 'POST' });
check('kilépés után 401', (await call('/api/admin/questions', { headers: { cookie: '' } })).status === 401);

console.log(failed ? `\n${failed} HIBA` : '\nMinden teszt rendben.');
process.exit(failed ? 1 : 0);
