import { Hono } from 'hono';
import {
  Env,
  HttpError,
  Tag,
  normalizeTags,
  nowIso,
  parseOptions,
  randomCode,
  sessionStatus,
  upsertTags,
} from './util';

export const adminApi = new Hono<{ Bindings: Env }>();

/* ---------- Segédfüggvények ---------- */

async function body<T = any>(c: any): Promise<T> {
  const b = await c.req.json().catch(() => null);
  if (!b || typeof b !== 'object') throw new HttpError(400, 'Hibás kérés (JSON szükséges).');
  return b as T;
}

function idParam(c: any, name = 'id'): number {
  const n = Number(c.req.param(name));
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Hibás azonosító.');
  return n;
}

function str(v: unknown, max = 2000): string {
  return String(v ?? '').trim().slice(0, max);
}

function optIso(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(String(v));
  if (isNaN(d.getTime())) throw new HttpError(400, 'Hibás dátum.');
  return d.toISOString();
}

type QuestionInput = {
  type: 'text' | 'choice' | 'scale';
  text: string;
  help: string | null;
  options: string | null;
  multiple: number;
  scale_min: number | null;
  scale_max: number | null;
  scale_min_label: string | null;
  scale_max_label: string | null;
};

function validateQuestion(b: any): QuestionInput {
  const type = b.type;
  if (!['text', 'choice', 'scale'].includes(type)) throw new HttpError(400, 'Ismeretlen kérdéstípus.');
  const text = str(b.text, 1000);
  if (!text) throw new HttpError(400, 'A kérdés szövege kötelező.');
  const q: QuestionInput = {
    type,
    text,
    help: str(b.help, 1000) || null,
    options: null,
    multiple: 0,
    scale_min: null,
    scale_max: null,
    scale_min_label: null,
    scale_max_label: null,
  };
  if (type === 'choice') {
    const opts = (Array.isArray(b.options) ? b.options : []).map((o: unknown) => str(o, 300)).filter(Boolean);
    if (opts.length < 2) throw new HttpError(400, 'Legalább két válaszlehetőség kell.');
    if (new Set(opts).size !== opts.length) throw new HttpError(400, 'A válaszlehetőségek nem ismétlődhetnek.');
    q.options = JSON.stringify(opts);
    q.multiple = b.multiple ? 1 : 0;
  }
  if (type === 'scale') {
    const min = Number(b.scale_min ?? 1);
    const max = Number(b.scale_max);
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max > 100 || max - min < 1 || max - min > 20) {
      throw new HttpError(400, 'A skála határai egész számok legyenek (pl. 1–5, legfeljebb 21 fokozat).');
    }
    q.scale_min = min;
    q.scale_max = max;
    q.scale_min_label = str(b.scale_min_label, 100) || null;
    q.scale_max_label = str(b.scale_max_label, 100) || null;
  }
  return q;
}

const QUESTION_LOCKED_SQL = `EXISTS (SELECT 1 FROM questionnaire_items i
  JOIN sessions s ON s.questionnaire_id = i.questionnaire_id
  JOIN responses r ON r.session_id = s.id WHERE i.question_id = qu.id)`;

const QUESTIONNAIRE_LOCKED_SQL = `EXISTS (SELECT 1 FROM sessions s JOIN responses r ON r.session_id = s.id
  WHERE s.questionnaire_id = q.id)`;

function mapQuestion(q: any) {
  return {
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
    archived: !!q.archived,
    created_at: q.created_at,
    updated_at: q.updated_at,
    ...(q.used_count !== undefined ? { used_count: q.used_count } : {}),
    ...(q.locked !== undefined ? { locked: !!q.locked } : {}),
  };
}

async function tagsFor(db: D1Database, table: 'questionnaire_tags' | 'session_tags', col: string, ids: number[]) {
  const map = new Map<number, Tag[]>();
  if (!ids.length) return map;
  const { results } = await db
    .prepare(
      `SELECT x.${col} AS owner, t.key, t.value FROM ${table} x JOIN tags t ON t.id = x.tag_id
       WHERE x.${col} IN (${ids.map(() => '?').join(',')}) ORDER BY t.key, t.value`
    )
    .bind(...ids)
    .all<any>();
  for (const r of results) {
    if (!map.has(r.owner)) map.set(r.owner, []);
    map.get(r.owner)!.push({ key: r.key, value: r.value });
  }
  return map;
}

async function setTags(db: D1Database, table: 'questionnaire_tags' | 'session_tags', col: string, ownerId: number, tags: Tag[]) {
  const ids = await upsertTags(db, tags);
  await db.batch([
    db.prepare(`DELETE FROM ${table} WHERE ${col} = ?`).bind(ownerId),
    ...ids.map((tid) => db.prepare(`INSERT OR IGNORE INTO ${table} (${col}, tag_id) VALUES (?, ?)`).bind(ownerId, tid)),
  ]);
}

/** "kulcs=érték" formátumú címkeszűrők */
function parseTagFilters(c: any): Tag[] {
  const raw: string[] = c.req.queries('tag') ?? [];
  return raw
    .map((s) => {
      const i = s.indexOf('=');
      return i > 0 ? { key: s.slice(0, i).trim(), value: s.slice(i + 1).trim() } : null;
    })
    .filter((t): t is Tag => !!t && !!t.key && !!t.value);
}

/* ---------- Címkék ---------- */

adminApi.get('/tags', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT t.key, t.value,
       (SELECT COUNT(*) FROM questionnaire_tags x WHERE x.tag_id = t.id) +
       (SELECT COUNT(*) FROM session_tags y WHERE y.tag_id = t.id) AS uses
     FROM tags t ORDER BY t.key, t.value`
  ).all<any>();
  return c.json(results.filter((r) => r.uses > 0));
});

/* ---------- Kérdések ---------- */

adminApi.get('/questions', async (c) => {
  const archived = c.req.query('archived') === '1' ? 1 : 0;
  const { results } = await c.env.DB.prepare(
    `SELECT qu.*, (SELECT COUNT(DISTINCT questionnaire_id) FROM questionnaire_items i WHERE i.question_id = qu.id) AS used_count,
       ${QUESTION_LOCKED_SQL} AS locked
     FROM questions qu WHERE qu.archived = ? ORDER BY qu.updated_at DESC`
  )
    .bind(archived)
    .all<any>();
  return c.json(results.map(mapQuestion));
});

adminApi.post('/questions', async (c) => {
  const q = validateQuestion(await body(c));
  const row = await c.env.DB.prepare(
    `INSERT INTO questions (type, text, help, options, multiple, scale_min, scale_max, scale_min_label, scale_max_label)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(q.type, q.text, q.help, q.options, q.multiple, q.scale_min, q.scale_max, q.scale_min_label, q.scale_max_label)
    .first<any>();
  return c.json(mapQuestion(row), 201);
});

adminApi.put('/questions/:id', async (c) => {
  const id = idParam(c);
  const db = c.env.DB;
  const locked = await db.prepare(`SELECT ${QUESTION_LOCKED_SQL} AS l FROM questions qu WHERE qu.id = ?`).bind(id).first<{ l: number }>();
  if (!locked) throw new HttpError(404, 'Nincs ilyen kérdés.');
  if (locked.l) throw new HttpError(409, 'Erre a kérdésre már érkezett válasz, ezért nem módosítható. Készíts másolatot.');
  const q = validateQuestion(await body(c));
  const row = await db
    .prepare(
      `UPDATE questions SET type=?, text=?, help=?, options=?, multiple=?, scale_min=?, scale_max=?, scale_min_label=?,
       scale_max_label=?, updated_at=? WHERE id=? RETURNING *`
    )
    .bind(q.type, q.text, q.help, q.options, q.multiple, q.scale_min, q.scale_max, q.scale_min_label, q.scale_max_label, nowIso(), id)
    .first<any>();
  return c.json(mapQuestion(row));
});

adminApi.post('/questions/:id/duplicate', async (c) => {
  const id = idParam(c);
  const row = await c.env.DB.prepare(
    `INSERT INTO questions (type, text, help, options, multiple, scale_min, scale_max, scale_min_label, scale_max_label)
     SELECT type, text || ' (másolat)', help, options, multiple, scale_min, scale_max, scale_min_label, scale_max_label
     FROM questions WHERE id = ? RETURNING *`
  )
    .bind(id)
    .first<any>();
  if (!row) throw new HttpError(404, 'Nincs ilyen kérdés.');
  return c.json(mapQuestion(row), 201);
});

adminApi.post('/questions/:id/archive', async (c) => {
  const id = idParam(c);
  const b = await body<{ archived?: boolean }>(c);
  await c.env.DB.prepare('UPDATE questions SET archived = ?, updated_at = ? WHERE id = ?').bind(b.archived ? 1 : 0, nowIso(), id).run();
  return c.json({ ok: true });
});

adminApi.delete('/questions/:id', async (c) => {
  const id = idParam(c);
  const used = await c.env.DB.prepare('SELECT 1 FROM questionnaire_items WHERE question_id = ? LIMIT 1').bind(id).first();
  if (used) throw new HttpError(409, 'A kérdés szerepel kérdéssorban, ezért nem törölhető. Archiválhatod.');
  await c.env.DB.prepare('DELETE FROM questions WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

/* ---------- Kérdéssorok ---------- */

adminApi.get('/questionnaires', async (c) => {
  const db = c.env.DB;
  const archived = c.req.query('archived') === '1' ? 1 : 0;
  const search = str(c.req.query('q'), 200);
  const tagFilters = parseTagFilters(c);
  const where: string[] = ['q.archived = ?'];
  const args: any[] = [archived];
  if (search) {
    where.push('q.title LIKE ?');
    args.push(`%${search}%`);
  }
  for (const t of tagFilters) {
    where.push(`EXISTS (SELECT 1 FROM questionnaire_tags x JOIN tags t ON t.id = x.tag_id
      WHERE x.questionnaire_id = q.id AND t.key = ? AND t.value = ?)`);
    args.push(t.key, t.value);
  }
  const { results } = await db
    .prepare(
      `SELECT q.*,
        (SELECT COUNT(*) FROM questionnaire_items i WHERE i.questionnaire_id = q.id) AS item_count,
        (SELECT COUNT(*) FROM sessions s WHERE s.questionnaire_id = q.id) AS session_count,
        (SELECT COUNT(*) FROM responses r JOIN sessions s ON s.id = r.session_id WHERE s.questionnaire_id = q.id) AS response_count
       FROM questionnaires q WHERE ${where.join(' AND ')} ORDER BY q.updated_at DESC`
    )
    .bind(...args)
    .all<any>();
  const tags = await tagsFor(db, 'questionnaire_tags', 'questionnaire_id', results.map((r) => r.id));
  return c.json(results.map((r) => ({ ...r, archived: !!r.archived, locked: r.response_count > 0, tags: tags.get(r.id) ?? [] })));
});

async function loadQuestionnaire(db: D1Database, id: number) {
  const q = await db.prepare(`SELECT q.*, ${QUESTIONNAIRE_LOCKED_SQL} AS locked FROM questionnaires q WHERE q.id = ?`).bind(id).first<any>();
  if (!q) throw new HttpError(404, 'Nincs ilyen kérdéssor.');
  const { results: items } = await db
    .prepare(
      `SELECT qu.*, i.required, i.position FROM questionnaire_items i JOIN questions qu ON qu.id = i.question_id
       WHERE i.questionnaire_id = ? ORDER BY i.position`
    )
    .bind(id)
    .all<any>();
  const { results: sessions } = await db
    .prepare(
      `SELECT s.id, s.code, s.name, s.opens_at, s.closes_at, s.closed, s.created_at, s.pin,
        (SELECT COUNT(*) FROM responses r WHERE r.session_id = s.id) AS response_count
       FROM sessions s WHERE s.questionnaire_id = ? ORDER BY s.created_at DESC`
    )
    .bind(id)
    .all<any>();
  const qtags = await tagsFor(db, 'questionnaire_tags', 'questionnaire_id', [id]);
  const stags = await tagsFor(db, 'session_tags', 'session_id', sessions.map((s) => s.id));
  return {
    id: q.id,
    title: q.title,
    description: q.description,
    archived: !!q.archived,
    locked: !!q.locked,
    created_at: q.created_at,
    updated_at: q.updated_at,
    tags: qtags.get(id) ?? [],
    items: items.map((it) => ({ ...mapQuestion(it), required: !!it.required })),
    sessions: sessions.map((s) => ({
      ...s,
      has_pin: !!s.pin,
      closed: !!s.closed,
      status: sessionStatus(s),
      tags: stags.get(s.id) ?? [],
    })),
  };
}

function validateItems(input: unknown): { question_id: number; required: boolean }[] {
  if (!Array.isArray(input)) return [];
  const items = input.map((i: any) => ({ question_id: Number(i?.question_id), required: !!i?.required }));
  if (items.some((i) => !Number.isInteger(i.question_id) || i.question_id <= 0)) throw new HttpError(400, 'Hibás kérdésazonosító.');
  if (new Set(items.map((i) => i.question_id)).size !== items.length) throw new HttpError(400, 'Egy kérdés csak egyszer szerepelhet a kérdéssorban.');
  return items;
}

async function writeItems(db: D1Database, qid: number, items: { question_id: number; required: boolean }[]) {
  if (items.length) {
    const { results } = await db
      .prepare(`SELECT id FROM questions WHERE id IN (${items.map(() => '?').join(',')})`)
      .bind(...items.map((i) => i.question_id))
      .all<any>();
    if (results.length !== items.length) throw new HttpError(400, 'Ismeretlen kérdés a listában.');
  }
  await db.batch([
    db.prepare('DELETE FROM questionnaire_items WHERE questionnaire_id = ?').bind(qid),
    ...items.map((it, idx) =>
      db
        .prepare('INSERT INTO questionnaire_items (questionnaire_id, question_id, position, required) VALUES (?, ?, ?, ?)')
        .bind(qid, it.question_id, idx, it.required ? 1 : 0)
    ),
  ]);
}

adminApi.get('/questionnaires/:id', async (c) => c.json(await loadQuestionnaire(c.env.DB, idParam(c))));

adminApi.post('/questionnaires', async (c) => {
  const db = c.env.DB;
  const b = await body(c);
  const title = str(b.title, 300);
  if (!title) throw new HttpError(400, 'A kérdéssor címe kötelező.');
  const items = validateItems(b.items);
  const row = await db
    .prepare('INSERT INTO questionnaires (title, description) VALUES (?, ?) RETURNING id')
    .bind(title, str(b.description, 3000) || null)
    .first<{ id: number }>();
  await writeItems(db, row!.id, items);
  await setTags(db, 'questionnaire_tags', 'questionnaire_id', row!.id, normalizeTags(b.tags));
  return c.json(await loadQuestionnaire(db, row!.id), 201);
});

adminApi.put('/questionnaires/:id', async (c) => {
  const db = c.env.DB;
  const id = idParam(c);
  const current = await loadQuestionnaire(db, id);
  const b = await body(c);
  const title = str(b.title, 300);
  if (!title) throw new HttpError(400, 'A kérdéssor címe kötelező.');
  if (b.items !== undefined) {
    const items = validateItems(b.items);
    const same =
      items.length === current.items.length &&
      items.every((it, i) => it.question_id === current.items[i].id && it.required === current.items[i].required);
    if (!same) {
      if (current.locked) {
        throw new HttpError(409, 'Erre a kérdéssorra már érkezett kitöltés, ezért a kérdései nem módosíthatók. Készíts másolatot.');
      }
      await writeItems(db, id, items);
    }
  }
  await db
    .prepare('UPDATE questionnaires SET title = ?, description = ?, updated_at = ? WHERE id = ?')
    .bind(title, str(b.description, 3000) || null, nowIso(), id)
    .run();
  if (b.tags !== undefined) await setTags(db, 'questionnaire_tags', 'questionnaire_id', id, normalizeTags(b.tags));
  return c.json(await loadQuestionnaire(db, id));
});

adminApi.post('/questionnaires/:id/duplicate', async (c) => {
  const db = c.env.DB;
  const src = await loadQuestionnaire(db, idParam(c));
  const row = await db
    .prepare('INSERT INTO questionnaires (title, description) VALUES (?, ?) RETURNING id')
    .bind(`${src.title} (másolat)`, src.description)
    .first<{ id: number }>();
  await writeItems(db, row!.id, src.items.map((i) => ({ question_id: i.id, required: i.required })));
  await setTags(db, 'questionnaire_tags', 'questionnaire_id', row!.id, src.tags);
  return c.json(await loadQuestionnaire(db, row!.id), 201);
});

adminApi.post('/questionnaires/:id/archive', async (c) => {
  const id = idParam(c);
  const b = await body<{ archived?: boolean }>(c);
  await c.env.DB.prepare('UPDATE questionnaires SET archived = ?, updated_at = ? WHERE id = ?').bind(b.archived ? 1 : 0, nowIso(), id).run();
  return c.json({ ok: true });
});

/* ---------- Alkalmak (QR + PIN) ---------- */

function applyPin(pin: unknown): string | null {
  const p = str(pin, 20);
  if (!p) return null;
  if (!/^[0-9A-Za-z]{4,12}$/.test(p)) throw new HttpError(400, 'A PIN 4–12 karakter legyen (számok, betűk).');
  return p;
}

adminApi.post('/questionnaires/:id/sessions', async (c) => {
  const db = c.env.DB;
  const qid = idParam(c);
  const q = await loadQuestionnaire(db, qid);
  if (!q.items.length) throw new HttpError(400, 'Üres kérdéssorhoz nem indítható alkalom.');
  const b = await body(c);
  const name = str(b.name, 200);
  if (!name) throw new HttpError(400, 'Az alkalom neve kötelező (pl. „7.b – 2026. december 8.”).');
  const opens = optIso(b.opens_at);
  const closes = optIso(b.closes_at);
  if (opens && closes && closes <= opens) throw new HttpError(400, 'A lezárás a megnyitás után legyen.');
  const pin = applyPin(b.pin);
  const row = await db
    .prepare(
      `INSERT INTO sessions (questionnaire_id, code, name, pin, opens_at, closes_at)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING id`
    )
    .bind(qid, randomCode(10), name, pin, opens, closes)
    .first<{ id: number }>();
  await setTags(db, 'session_tags', 'session_id', row!.id, normalizeTags(b.tags));
  return c.json(await loadSessionDetail(db, row!.id), 201);
});

async function loadSessionDetail(db: D1Database, id: number) {
  const s = await db
    .prepare(
      `SELECT s.id, s.questionnaire_id, s.code, s.name, s.opens_at, s.closes_at, s.closed, s.created_at,
        s.pin, q.title AS questionnaire_title,
        (SELECT COUNT(*) FROM responses r WHERE r.session_id = s.id) AS response_count
       FROM sessions s JOIN questionnaires q ON q.id = s.questionnaire_id WHERE s.id = ?`
    )
    .bind(id)
    .first<any>();
  if (!s) throw new HttpError(404, 'Nincs ilyen alkalom.');
  const stags = await tagsFor(db, 'session_tags', 'session_id', [id]);
  const qtags = await tagsFor(db, 'questionnaire_tags', 'questionnaire_id', [s.questionnaire_id]);
  return {
    ...s,
    has_pin: !!s.pin,
    closed: !!s.closed,
    status: sessionStatus(s),
    tags: stags.get(id) ?? [],
    questionnaire_tags: qtags.get(s.questionnaire_id) ?? [],
  };
}

adminApi.get('/sessions/:id', async (c) => c.json(await loadSessionDetail(c.env.DB, idParam(c))));

adminApi.put('/sessions/:id', async (c) => {
  const db = c.env.DB;
  const id = idParam(c);
  await loadSessionDetail(db, id);
  const b = await body(c);
  const name = str(b.name, 200);
  if (!name) throw new HttpError(400, 'Az alkalom neve kötelező.');
  const opens = optIso(b.opens_at);
  const closes = optIso(b.closes_at);
  if (opens && closes && closes <= opens) throw new HttpError(400, 'A lezárás a megnyitás után legyen.');
  await db
    .prepare('UPDATE sessions SET name = ?, opens_at = ?, closes_at = ?, closed = ? WHERE id = ?')
    .bind(name, opens, closes, b.closed ? 1 : 0, id)
    .run();
  // pin: undefined = marad; '' = törlés; érték = új PIN
  if (b.pin !== undefined) {
    const pin = applyPin(b.pin);
    await db.prepare('UPDATE sessions SET pin = ? WHERE id = ?').bind(pin, id).run();
  }
  if (b.tags !== undefined) await setTags(db, 'session_tags', 'session_id', id, normalizeTags(b.tags));
  return c.json(await loadSessionDetail(db, id));
});

adminApi.delete('/sessions/:id', async (c) => {
  const id = idParam(c);
  const has = await c.env.DB.prepare('SELECT 1 FROM responses WHERE session_id = ? LIMIT 1').bind(id).first();
  if (has) throw new HttpError(409, 'Ehhez az alkalomhoz már érkezett kitöltés, ezért nem törölhető. Lezárhatod.');
  await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

/* ---------- Eredmények: keresés, összesítés, export ---------- */

/** Alkalmak keresése címke (alkalom VAGY kérdéssor címkéje), dátum és kérdéssor szerint. */
async function findSessions(c: any) {
  const db: D1Database = c.env.DB;
  const where: string[] = ['1=1'];
  const args: any[] = [];
  const qid = c.req.query('questionnaire_id');
  if (qid) {
    where.push('s.questionnaire_id = ?');
    args.push(Number(qid));
  }
  const sid = c.req.query('session_id');
  if (sid) {
    where.push('s.id = ?');
    args.push(Number(sid));
  }
  const from = c.req.query('from');
  if (from) {
    where.push('COALESCE(s.opens_at, s.created_at) >= ?');
    args.push(optIso(from));
  }
  const to = c.req.query('to');
  if (to) {
    // a "to" napot is beleértjük
    const d = new Date(String(to));
    if (!isNaN(d.getTime())) {
      d.setUTCDate(d.getUTCDate() + 1);
      where.push('COALESCE(s.opens_at, s.created_at) < ?');
      args.push(d.toISOString());
    }
  }
  const search = str(c.req.query('q'), 200);
  if (search) {
    where.push('(s.name LIKE ? OR q.title LIKE ?)');
    args.push(`%${search}%`, `%${search}%`);
  }
  for (const t of parseTagFilters(c)) {
    where.push(`(EXISTS (SELECT 1 FROM session_tags x JOIN tags t ON t.id = x.tag_id WHERE x.session_id = s.id AND t.key = ? AND t.value = ?)
      OR EXISTS (SELECT 1 FROM questionnaire_tags y JOIN tags t ON t.id = y.tag_id WHERE y.questionnaire_id = s.questionnaire_id AND t.key = ? AND t.value = ?))`);
    args.push(t.key, t.value, t.key, t.value);
  }
  const { results } = await db
    .prepare(
      `SELECT s.id, s.questionnaire_id, s.code, s.name, s.opens_at, s.closes_at, s.closed, s.created_at,
        s.pin, q.title AS questionnaire_title,
        (SELECT COUNT(*) FROM responses r WHERE r.session_id = s.id) AS response_count
       FROM sessions s JOIN questionnaires q ON q.id = s.questionnaire_id
       WHERE ${where.join(' AND ')} ORDER BY COALESCE(s.opens_at, s.created_at) DESC LIMIT 500`
    )
    .bind(...args)
    .all<any>();
  const stags = await tagsFor(db, 'session_tags', 'session_id', results.map((r) => r.id));
  const qtags = await tagsFor(db, 'questionnaire_tags', 'questionnaire_id', [...new Set(results.map((r) => r.questionnaire_id))]);
  return results.map((s) => ({
    ...s,
    has_pin: !!s.pin,
    closed: !!s.closed,
    status: sessionStatus(s),
    tags: stags.get(s.id) ?? [],
    questionnaire_tags: qtags.get(s.questionnaire_id) ?? [],
  }));
}

adminApi.get('/sessions', async (c) => c.json(await findSessions(c)));

/** Kérdésenkénti összesítés egy vagy több alkalomra (azonos kérdéssor). */
adminApi.get('/summary', async (c) => {
  const db = c.env.DB;
  const sessions = await findSessions(c);
  if (!sessions.length) return c.json({ sessions: [], questions: [], response_count: 0 });
  const qids = new Set(sessions.map((s) => s.questionnaire_id));
  if (qids.size > 1) throw new HttpError(400, 'Az összesítéshez szűkíts egy kérdéssorra.');
  const questionnaireId = sessions[0].questionnaire_id;
  const sids = sessions.map((s) => s.id);
  const ph = sids.map(() => '?').join(',');
  const { results: items } = await db
    .prepare(
      `SELECT qu.* FROM questionnaire_items i JOIN questions qu ON qu.id = i.question_id
       WHERE i.questionnaire_id = ? ORDER BY i.position`
    )
    .bind(questionnaireId)
    .all<any>();
  const { results: ans } = await db
    .prepare(
      `SELECT a.question_id, a.value_text, a.value_number, r.submitted_at FROM answers a
       JOIN responses r ON r.id = a.response_id WHERE r.session_id IN (${ph}) ORDER BY r.submitted_at`
    )
    .bind(...sids)
    .all<any>();
  const total = sessions.reduce((n, s) => n + s.response_count, 0);
  const byQ = new Map<number, any[]>();
  for (const a of ans) {
    if (!byQ.has(a.question_id)) byQ.set(a.question_id, []);
    byQ.get(a.question_id)!.push(a);
  }
  const questions = items.map((q) => {
    const list = byQ.get(q.id) ?? [];
    const base = mapQuestion(q);
    if (q.type === 'text') return { ...base, answered: list.length, texts: list.map((a) => a.value_text) };
    if (q.type === 'scale') {
      const counts: Record<number, number> = {};
      for (let v = q.scale_min; v <= q.scale_max; v++) counts[v] = 0;
      let sum = 0;
      for (const a of list) {
        counts[a.value_number] = (counts[a.value_number] ?? 0) + 1;
        sum += a.value_number;
      }
      return { ...base, answered: list.length, counts, average: list.length ? sum / list.length : null };
    }
    const opts = parseOptions(q.options);
    const counts = opts.map(() => 0);
    for (const a of list) if (a.value_number >= 0 && a.value_number < counts.length) counts[a.value_number]++;
    // több választásnál a válaszadók száma: egyedi válaszok
    return { ...base, answered: q.multiple ? undefined : list.length, counts };
  });
  // több választásos kérdéseknél a válaszadók száma
  const { results: multiAnswered } = await db
    .prepare(
      `SELECT a.question_id, COUNT(DISTINCT a.response_id) AS n FROM answers a JOIN responses r ON r.id = a.response_id
       WHERE r.session_id IN (${ph}) GROUP BY a.question_id`
    )
    .bind(...sids)
    .all<any>();
  const ansMap = new Map(multiAnswered.map((r) => [r.question_id, r.n]));
  for (const q of questions) if (q.answered === undefined) q.answered = ansMap.get(q.id) ?? 0;
  return c.json({ sessions, questions, response_count: total });
});

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function fmtLocal(iso: string): string {
  // Budapesti idő szerint, Excel által értelmezhető formában
  return new Date(iso).toLocaleString('sv-SE', { timeZone: 'Europe/Budapest' });
}

/** CSV export (pontosvessző-elválasztó, UTF-8 BOM – a magyar Excel így nyitja meg helyesen). */
adminApi.get('/export.csv', async (c) => {
  const db = c.env.DB;
  const sessions = await findSessions(c);
  if (!sessions.length) throw new HttpError(404, 'Nincs a szűrésnek megfelelő alkalom.');
  const qids = new Set(sessions.map((s) => s.questionnaire_id));
  if (qids.size > 1) throw new HttpError(400, 'Az exporthoz szűkíts egy kérdéssorra.');
  const questionnaireId = sessions[0].questionnaire_id;
  const sids = sessions.map((s) => s.id);
  const ph = sids.map(() => '?').join(',');
  const { results: items } = await db
    .prepare(
      `SELECT qu.id, qu.text, qu.type FROM questionnaire_items i JOIN questions qu ON qu.id = i.question_id
       WHERE i.questionnaire_id = ? ORDER BY i.position`
    )
    .bind(questionnaireId)
    .all<any>();
  const { results: resp } = await db
    .prepare(`SELECT id, session_id, submitted_at FROM responses WHERE session_id IN (${ph}) ORDER BY submitted_at`)
    .bind(...sids)
    .all<any>();
  const { results: ans } = await db
    .prepare(
      `SELECT a.response_id, a.question_id, a.value_text, a.value_number FROM answers a
       JOIN responses r ON r.id = a.response_id WHERE r.session_id IN (${ph})`
    )
    .bind(...sids)
    .all<any>();
  const qType = new Map(items.map((q) => [q.id, q.type]));
  const cell = new Map<string, string[]>();
  for (const a of ans) {
    const k = `${a.response_id}|${a.question_id}`;
    if (!cell.has(k)) cell.set(k, []);
    cell.get(k)!.push(qType.get(a.question_id) === 'scale' ? String(a.value_number) : a.value_text);
  }
  const sMap = new Map(sessions.map((s) => [s.id, s]));
  const tagKeys = [...new Set(sessions.flatMap((s) => [...s.questionnaire_tags, ...s.tags].map((t: Tag) => t.key)))].sort();

  const header = ['Kitöltés azonosító', 'Alkalom', 'Beküldve', ...tagKeys.map((k) => `Címke: ${k}`), ...items.map((q, i) => `${i + 1}. ${q.text}`)];
  const lines = [header.map(csvCell).join(';')];
  for (const r of resp) {
    const s = sMap.get(r.session_id)!;
    const allTags: Tag[] = [...s.questionnaire_tags, ...s.tags];
    const tagCols = tagKeys.map((k) => allTags.filter((t) => t.key === k).map((t) => t.value).join(', '));
    const qCols = items.map((q) => (cell.get(`${r.id}|${q.id}`) ?? []).join('; '));
    lines.push([r.id, s.name, fmtLocal(r.submitted_at), ...tagCols, ...qCols].map(csvCell).join(';'));
  }
  const filename = `kerdoiv-${questionnaireId}-${new Date().toISOString().slice(0, 10)}.csv`;
  return new Response('﻿' + lines.join('\r\n') + '\r\n', {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
});
