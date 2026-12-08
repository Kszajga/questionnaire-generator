import QRCode from 'qrcode';
import { useEffect, useState } from 'preact/hooks';
import { api, fillUrl, fmtDate, fromLocalInput, SessionInfo, Tag, toLocalInput } from '../api';
import { linkProps } from '../router';
import { ErrorBox, loadAllTags, Modal, StatusBadge, TagChips, TagEditor } from '../ui';
import { Summary } from './Results';

function randomPin() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export function SessionForm({
  questionnaireId,
  initial,
  onSaved,
  onCancel,
}: {
  questionnaireId: number;
  initial?: SessionInfo;
  onSaved: (s: SessionInfo) => void;
  onCancel: () => void;
}) {
  const today = new Date().toLocaleDateString('hu-HU');
  const [name, setName] = useState(initial?.name ?? '');
  const [usePin, setUsePin] = useState(initial ? initial.has_pin : true);
  const [pin, setPin] = useState(initial?.pin ?? randomPin());
  const [opens, setOpens] = useState(toLocalInput(initial?.opens_at));
  const [closes, setCloses] = useState(toLocalInput(initial?.closes_at));
  const [closed, setClosed] = useState(initial?.closed ?? false);
  const [tags, setTags] = useState<Tag[]>(initial?.tags ?? []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = {
        name,
        pin: usePin ? pin : '',
        opens_at: fromLocalInput(opens),
        closes_at: fromLocalInput(closes),
        closed,
        tags,
      };
      const r = initial
        ? await api<SessionInfo>(`/api/admin/sessions/${initial.id}`, { method: 'PUT', body })
        : await api<SessionInfo>(`/api/admin/questionnaires/${questionnaireId}/sessions`, { body });
      loadAllTags(true);
      onSaved(r);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class="stack" onSubmit={save}>
      <label>
        Alkalom neve
        <input value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} placeholder={`pl. 7.b – ${today}`} required autoFocus />
      </label>
      <div>
        <label class="check">
          <input type="checkbox" checked={usePin} onChange={(e) => setUsePin((e.target as HTMLInputElement).checked)} /> PIN-kód a kezdéshez
        </label>
        {usePin && (
          <div class="row">
            <input class="pin-admin" value={pin} onInput={(e) => setPin((e.target as HTMLInputElement).value.trim())} maxLength={12} />
            <button type="button" class="btn" onClick={() => setPin(randomPin())}>
              Új véletlen PIN
            </button>
          </div>
        )}
      </div>
      <div class="grid2">
        <label>
          Megnyitás <span class="muted">(üresen: azonnal)</span>
          <input type="datetime-local" value={opens} onInput={(e) => setOpens((e.target as HTMLInputElement).value)} />
        </label>
        <label>
          Lezárás <span class="muted">(üresen: nincs)</span>
          <input type="datetime-local" value={closes} onInput={(e) => setCloses((e.target as HTMLInputElement).value)} />
        </label>
      </div>
      {initial && (
        <label class="check">
          <input type="checkbox" checked={closed} onChange={(e) => setClosed((e.target as HTMLInputElement).checked)} /> Kézzel lezárva (nem tölthető ki)
        </label>
      )}
      <div>
        <span class="label">Címkék</span>
        <p class="muted small">Pl. iskola, osztály, dátum – ezekre lehet később keresni.</p>
        <TagEditor value={tags} onChange={setTags} idPrefix="sess" />
      </div>
      <ErrorBox error={error} />
      <div class="row end">
        <button type="button" class="btn ghost" onClick={onCancel}>
          Mégse
        </button>
        <button class="btn primary" disabled={busy}>
          {busy ? 'Mentés…' : initial ? 'Mentés' : 'Alkalom létrehozása'}
        </button>
      </div>
    </form>
  );
}

export function SessionPage({ id }: { id: string }) {
  const [s, setS] = useState<SessionInfo | null>(null);
  const [qr, setQr] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = () =>
    api<SessionInfo>(`/api/admin/sessions/${id}`)
      .then(setS)
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, [id]);

  useEffect(() => {
    if (s) QRCode.toDataURL(fillUrl(s.code), { width: 800, margin: 2, errorCorrectionLevel: 'M' }).then(setQr);
  }, [s?.code]);

  if (!s) return <div class="page">{error ? <ErrorBox error={error} /> : <p class="muted">Betöltés…</p>}</div>;

  const url = fillUrl(s.code);
  const safeName = s.name.replace(/[^\p{L}\p{N} _.-]+/gu, '').trim() || 'qr';

  async function remove() {
    if (!confirm('Biztosan törlöd ezt az alkalmat?')) return;
    try {
      await api(`/api/admin/sessions/${id}`, { method: 'DELETE' });
      history.back();
    } catch (e: any) {
      setError(e.message);
    }
  }

  return (
    <div class="page">
      <div class="page-head no-print">
        <div>
          <a class="muted small" {...linkProps(`/admin/kerdessor/${s.questionnaire_id}`)}>
            ‹ {s.questionnaire_title}
          </a>
          <h1>
            {s.name} <StatusBadge status={s.status} />
          </h1>
        </div>
        <div class="actions">
          <button class="btn" onClick={() => setEditing(true)}>
            Beállítások
          </button>
          {!s.response_count && (
            <button class="btn ghost danger" onClick={remove}>
              Törlés
            </button>
          )}
        </div>
      </div>
      <ErrorBox error={error} />

      <section class="card qr-card print-area">
        <div class="qr-print-head">
          <h2>{s.questionnaire_title}</h2>
          <p>{s.name}</p>
        </div>
        {qr && <img src={qr} alt={`QR-kód: ${url}`} class="qr" />}
        <div class="qr-info">
          <p class="url">{url}</p>
          {s.pin && (
            <p class="pin-show">
              PIN: <b>{s.pin}</b>
            </p>
          )}
          <p class="muted small no-print">
            {s.opens_at ? `Nyit: ${fmtDate(s.opens_at)}` : 'Azonnal nyitva'}
            {s.closes_at ? ` · Zár: ${fmtDate(s.closes_at)}` : ''}
          </p>
          <TagChips tags={[...(s.questionnaire_tags ?? []), ...s.tags]} />
        </div>
        <div class="row no-print">
          <a class="btn" href={qr} download={`${safeName}.png`}>
            QR letöltése (PNG)
          </a>
          <button class="btn" onClick={() => window.print()}>
            Nyomtatás
          </button>
          <button
            class="btn"
            onClick={() => {
              navigator.clipboard.writeText(url).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            {copied ? 'Másolva ✓' : 'Link másolása'}
          </button>
          <a class="btn ghost" href={url} target="_blank" rel="noopener">
            Megnyitás
          </a>
        </div>
      </section>

      <section class="card no-print">
        <div class="section-head">
          <h2>Eredmények ({s.response_count} kitöltés)</h2>
          {s.response_count > 0 && (
            <a class="btn" href={`/api/admin/export.csv?session_id=${s.id}`}>
              CSV export
            </a>
          )}
        </div>
        <Summary query={`session_id=${s.id}`} key={s.response_count} />
        <button class="btn ghost small" onClick={load}>
          ↻ Frissítés
        </button>
      </section>

      {editing && (
        <Modal title="Alkalom beállításai" onClose={() => setEditing(false)}>
          <SessionForm
            questionnaireId={s.questionnaire_id}
            initial={s}
            onCancel={() => setEditing(false)}
            onSaved={(n) => {
              setS(n);
              setEditing(false);
            }}
          />
        </Modal>
      )}
    </div>
  );
}
