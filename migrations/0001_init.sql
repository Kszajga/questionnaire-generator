-- Kérdőív-generátor: kezdeti séma
PRAGMA foreign_keys = ON;

CREATE TABLE questions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  type            TEXT    NOT NULL CHECK (type IN ('text', 'choice', 'scale')),
  text            TEXT    NOT NULL,
  help            TEXT,
  options         TEXT,              -- JSON tömb (választási lehetőségek szövegei), csak 'choice' esetén
  multiple        INTEGER NOT NULL DEFAULT 0, -- 'choice': több válasz jelölhető
  scale_min       INTEGER,
  scale_max       INTEGER,
  scale_min_label TEXT,
  scale_max_label TEXT,
  archived        INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE questionnaires (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT    NOT NULL,
  description TEXT,
  archived    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE questionnaire_items (
  questionnaire_id INTEGER NOT NULL REFERENCES questionnaires(id) ON DELETE CASCADE,
  question_id      INTEGER NOT NULL REFERENCES questions(id),
  position         INTEGER NOT NULL,
  required         INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (questionnaire_id, position)
);
CREATE INDEX idx_items_question ON questionnaire_items(question_id);

-- Kulcs–érték címkék (pl. iskola=Petőfi, osztály=7.b, év=2026)
CREATE TABLE tags (
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  key   TEXT NOT NULL,
  value TEXT NOT NULL,
  UNIQUE (key, value)
);

CREATE TABLE questionnaire_tags (
  questionnaire_id INTEGER NOT NULL REFERENCES questionnaires(id) ON DELETE CASCADE,
  tag_id           INTEGER NOT NULL REFERENCES tags(id),
  PRIMARY KEY (questionnaire_id, tag_id)
);

-- Alkalom: egy kérdéssor egy konkrét kitöltése, saját QR-ral és PIN-nel
CREATE TABLE sessions (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  questionnaire_id INTEGER NOT NULL REFERENCES questionnaires(id),
  code             TEXT    NOT NULL UNIQUE, -- a QR-kódban szereplő véletlen azonosító
  name             TEXT    NOT NULL,
  pin              TEXT,                    -- NULL = nincs PIN (adminban látható, hogy kinyomtatható legyen)
  opens_at         TEXT,                    -- ISO UTC, NULL = azonnal
  closes_at        TEXT,                    -- ISO UTC, NULL = nincs lezárás
  closed           INTEGER NOT NULL DEFAULT 0, -- kézi lezárás
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_sessions_q ON sessions(questionnaire_id);

CREATE TABLE session_tags (
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  tag_id     INTEGER NOT NULL REFERENCES tags(id),
  PRIMARY KEY (session_id, tag_id)
);

-- Kitöltések: anonim, csak a böngésző-token hash-e kerül tárolásra
CREATE TABLE responses (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id   INTEGER NOT NULL REFERENCES sessions(id),
  device_hash  TEXT    NOT NULL,
  submitted_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (session_id, device_hash)
);

-- Válaszok kérdésenként külön sorban (több választásnál opciónként egy sor)
CREATE TABLE answers (
  response_id  INTEGER NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  question_id  INTEGER NOT NULL REFERENCES questions(id),
  value_text   TEXT,    -- szabadszöveg, ill. a választott opció szövege
  value_number INTEGER  -- skálaérték, ill. a választott opció sorszáma (0-tól)
);
CREATE INDEX idx_answers_resp ON answers(response_id);
CREATE INDEX idx_answers_q ON answers(question_id);

-- Hibás PIN-próbálkozások (anonim, eszköz-hash alapján)
CREATE TABLE pin_failures (
  session_id  INTEGER NOT NULL,
  device_hash TEXT    NOT NULL,
  at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_pin_fail ON pin_failures(session_id, device_hash, at);
