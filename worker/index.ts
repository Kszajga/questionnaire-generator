import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { adminApi } from './admin';
import { publicApi } from './public';
import { Env, HttpError, safeEqual, sha256, signToken, verifyToken } from './util';

const COOKIE = 'qg_admin';
const SESSION_HOURS = 12;
const LOGIN_MAX_FAILS = 10;
const LOGIN_WINDOW_MIN = 15;

const app = new Hono<{ Bindings: Env }>();

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message }, err.status as any);
  console.error(err);
  return c.json({ error: 'Váratlan szerverhiba. Próbáld újra.' }, 500);
});

// Alap biztonsági fejlécek az API-válaszokra
app.use('/api/*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
});

// Módosító admin kéréseknél JSON kötelező (CSRF elleni védelem a SameSite=Strict süti mellett)
app.use('/api/*', async (c, next) => {
  if (!['GET', 'HEAD'].includes(c.req.method)) {
    const ct = c.req.header('Content-Type') || '';
    if (!ct.includes('application/json')) throw new HttpError(415, 'JSON kérés szükséges.');
  }
  await next();
});

/* ---------- Admin belépés ---------- */

app.post('/api/auth/login', async (c) => {
  const db = c.env.DB;
  if (!c.env.ADMIN_PASSWORD) throw new HttpError(500, 'Az ADMIN_PASSWORD titok nincs beállítva a szerveren.');
  const since = new Date(Date.now() - LOGIN_WINDOW_MIN * 60_000).toISOString();
  const fails = await db
    .prepare("SELECT COUNT(*) AS n FROM pin_failures WHERE session_id = 0 AND device_hash = 'admin-login' AND at > ?")
    .bind(since)
    .first<{ n: number }>();
  if ((fails?.n ?? 0) >= LOGIN_MAX_FAILS) throw new HttpError(429, `Túl sok sikertelen belépés. Próbáld újra ${LOGIN_WINDOW_MIN} perc múlva.`);

  const b = await c.req.json<{ password?: string }>().catch(() => ({} as { password?: string }));
  const ok = safeEqual(await sha256(String(b.password ?? '')), await sha256(c.env.ADMIN_PASSWORD));
  if (!ok) {
    await db.prepare("INSERT INTO pin_failures (session_id, device_hash) VALUES (0, 'admin-login')").run();
    throw new HttpError(401, 'Hibás jelszó.');
  }
  const token = await signToken(c.env, 'admin', SESSION_HOURS * 3600);
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Strict',
    path: '/',
    maxAge: SESSION_HOURS * 3600,
  });
  return c.json({ ok: true });
});

app.post('/api/auth/logout', (c) => {
  deleteCookie(c, COOKIE, { path: '/' });
  return c.json({ ok: true });
});

app.get('/api/auth/me', async (c) => {
  const ok = (await verifyToken(c.env, getCookie(c, COOKIE))) === 'admin';
  return c.json({ admin: ok });
});

app.use('/api/admin/*', async (c, next) => {
  if ((await verifyToken(c.env, getCookie(c, COOKIE))) !== 'admin') throw new HttpError(401, 'Be kell jelentkezned.');
  await next();
});

app.route('/api/admin', adminApi);
app.route('/api/public', publicApi);

app.all('/api/*', (c) => c.json({ error: 'Nincs ilyen végpont.' }, 404));

// Minden más: a statikus felület (SPA)
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
