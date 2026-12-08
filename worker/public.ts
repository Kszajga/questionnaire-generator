import { Hono } from 'hono';
import { Env, HttpError, safeEqual, parseOptions, sessionStatus, sha256, signToken, verifyToken } from './util';

type SessionRow = {
  id: number;
  questionnaire_id: number;
  code: string;
  name: string;
  pin: string | null;
  opens_at: string | null;
  closes_at: string | null;
  closed: number;
  title: string;
  description: string | null;
};

const PIN_MAX_FAILS = 5;
const PIN_WINDOW_MIN = 10;
const MAX_TEXT = 5000;

export const publicApi = new Hono<{ Bindings: Env }>();

async function loadSession(db: D1Database, code: string): Promise<SessionRow> {
  const s = await db
    .prepare(
      `SELECT s.*, q.title, q.description FROM sessions s
       JOIN questionnaires q ON q.id = s.questionnaire_id WHERE s.code = ?`
    )
    .bind(code)
    .first<SessionRow>();
  if (!s) throw new HttpError(404, 'Nincs ilyen kérdőív. Ellenőrizd a QR-kódot vagy a linket.');
  return s;
}

function deviceToken(c: { req: { header: (n: string) => string | undefined } }): string {
  const t = (c.req.header('X-Device-Token') || '').trim();
  if (!/^[A-Za-z0-9-]{16,64}$/.test(t)) throw new HttpError(400, 'Hiányzó eszközazonosító. Frissítsd az oldalt.');
  return t;
}

async function deviceHash(sessionId: number, token: string) {
  return sha256(`${sessionId}|${token}`);
}

async function alreadySubmitted(db: D1Database, sessionId: number, dh: string) {
  const r = await db.prepare('SELECT 1 FROM responses WHERE session_id = ? AND device_hash = ?').bind(sessionId, dh).first();
  return !!r;
}

function statusMessage(status: string) {
  if (status === 'not_yet') return 'Ez a kérdőív még nem nyílt meg.';
  if (status === 'closed') return 'Ez a kérdőív már lezárult.';
  return '';
}

publicApi.get('/s/:code', async (c) => {
  const s = await loadSession(c.env.DB, c.req.param('code'));
  const dh = await deviceHash(s.id, deviceToken(c));
  return c.json({
    title: s.title,
    description: s.description,
    status: sessionStatus(s),
    opens_at: s.opens_at,
    closes_at: s.closes_at,
    requiresPin: !!s.pin,
    alreadySubmitted: await alreadySubmitted(c.env.DB, s.id, dh),
  });
});

publicApi.post('/s/:code/start', async (c) => {
  const db = c.env.DB;
  const s = await loadSession(db, c.req.param('code'));
  const st = sessionStatus(s);
  if (st !== 'open') throw new HttpError(403, statusMessage(st));
  const dh = await deviceHash(s.id, deviceToken(c));
  if (await alreadySubmitted(db, s.id, dh)) throw new HttpError(409, 'Erről az eszközről már beküldték ezt a kérdőívet.');

  if (s.pin) {
    const since = new Date(Date.now() - PIN_WINDOW_MIN * 60_000).toISOString();
    const fails = await db
      .prepare('SELECT COUNT(*) AS n FROM pin_failures WHERE session_id = ? AND device_hash = ? AND at > ?')
      .bind(s.id, dh, since)
      .first<{ n: number }>();
    if ((fails?.n ?? 0) >= PIN_MAX_FAILS) {
      throw new HttpError(429, `Túl sok hibás PIN. Próbáld újra ${PIN_WINDOW_MIN} perc múlva.`);
    }
    const body = await c.req.json<{ pin?: string }>().catch(() => ({} as { pin?: string }));
    const pin = String(body.pin ?? '').trim();
    const ok = !!pin && safeEqual(pin.toUpperCase(), s.pin.toUpperCase());
    if (!ok) {
      await db.prepare('INSERT INTO pin_failures (session_id, device_hash) VALUES (?, ?)').bind(s.id, dh).run();
      throw new HttpError(401, 'Hibás PIN-kód.');
    }
  }

  const { results } = await db
    .prepare(
      `SELECT qu.id, qu.type, qu.text, qu.help, qu.options, qu.multiple, qu.scale_min, qu.scale_max,
              qu.scale_min_label, qu.scale_max_label, i.required
       FROM questionnaire_items i JOIN questions qu ON qu.id = i.question_id
       WHERE i.questionnaire_id = ? ORDER BY i.position`
    )
    .bind(s.questionnaire_id)
    .all<any>();

  const questions = results.map((q) => ({
    id: q.id,
    type: q.type,
    text: q.text,
    help: q.help,
    options: parseOptions(q.options),
    multiple: !!q.multiple,
    scale_min: q.scale_min,
    scale_max: q.scale_max,
    scale_min_label: q.scale_min_label,
    scale_max_label: q.scale_max_label,
    required: !!q.required,
  }));

  // 3 órás kitöltési token: igazolja, hogy a PIN rendben volt
  const startToken = await signToken(c.env, `start|${s.id}|${dh}`, 3 * 3600);
  return c.json({ title: s.title, description: s.description, questions, startToken });
});

publicApi.post('/s/:code/submit', async (c) => {
  const db = c.env.DB;
  const s = await loadSession(db, c.req.param('code'));
  const st = sessionStatus(s);
  if (st !== 'open') throw new HttpError(403, statusMessage(st));
  const dh = await deviceHash(s.id, deviceToken(c));
  const body = await c.req.json<{ startToken?: string; answers?: Record<string, unknown> }>().catch(() => null);
  if (!body) throw new HttpError(400, 'Hibás kérés.');
  const payload = await verifyToken(c.env, body.startToken);
  if (payload !== `start|${s.id}|${dh}`) throw new HttpError(401, 'A kitöltési munkamenet lejárt. Kezdd újra a kérdőívet.');
  if (await alreadySubmitted(db, s.id, dh)) throw new HttpError(409, 'Erről az eszközről már beküldték ezt a kérdőívet.');

  const { results: qs } = await db
    .prepare(
      `SELECT qu.id, qu.type, qu.text, qu.options, qu.multiple, qu.scale_min, qu.scale_max, i.required
       FROM questionnaire_items i JOIN questions qu ON qu.id = i.question_id
       WHERE i.questionnaire_id = ? ORDER BY i.position`
    )
    .bind(s.questionnaire_id)
    .all<any>();

  const answers = body.answers ?? {};
  const rows: { qid: number; text: string | null; num: number | null }[] = [];
  const errors: Record<number, string> = {};

  for (const q of qs) {
    const raw = answers[String(q.id)];
    const empty =
      raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '') || (Array.isArray(raw) && raw.length === 0);
    if (empty) {
      if (q.required) errors[q.id] = 'Kötelező kérdés.';
      continue;
    }
    if (q.type === 'text') {
      const t = String(raw).trim();
      if (t.length > MAX_TEXT) errors[q.id] = `Legfeljebb ${MAX_TEXT} karakter.`;
      else rows.push({ qid: q.id, text: t, num: null });
    } else if (q.type === 'scale') {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < q.scale_min || n > q.scale_max) errors[q.id] = 'Érvénytelen skálaérték.';
      else rows.push({ qid: q.id, text: null, num: n });
    } else if (q.type === 'choice') {
      const opts = parseOptions(q.options);
      const arr = (Array.isArray(raw) ? raw : [raw]).map(Number);
      const uniq = [...new Set(arr)];
      if (uniq.some((i) => !Number.isInteger(i) || i < 0 || i >= opts.length)) errors[q.id] = 'Érvénytelen választás.';
      else if (!q.multiple && uniq.length > 1) errors[q.id] = 'Csak egy válasz jelölhető.';
      else for (const i of uniq.sort((a, b) => a - b)) rows.push({ qid: q.id, text: opts[i], num: i });
    }
  }
  if (Object.keys(errors).length) return c.json({ error: 'Kérjük, javítsd a jelölt válaszokat.', fieldErrors: errors }, 422);

  const stmts = [
    db.prepare('INSERT INTO responses (session_id, device_hash) VALUES (?, ?)').bind(s.id, dh),
    ...rows.map((r) =>
      db
        .prepare(
          `INSERT INTO answers (response_id, question_id, value_text, value_number)
           VALUES ((SELECT id FROM responses WHERE session_id = ? AND device_hash = ?), ?, ?, ?)`
        )
        .bind(s.id, dh, r.qid, r.text, r.num)
    ),
  ];
  try {
    await db.batch(stmts);
  } catch (e: any) {
    if (String(e?.message || e).includes('UNIQUE')) throw new HttpError(409, 'Erről az eszközről már beküldték ezt a kérdőívet.');
    throw e;
  }
  return c.json({ ok: true });
});
