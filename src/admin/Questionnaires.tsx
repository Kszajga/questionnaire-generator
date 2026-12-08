import { useEffect, useState } from 'preact/hooks';
import { api, fmtDate, Question, Questionnaire, Tag, tagQuery, TYPE_LABEL } from '../api';
import { linkProps, navigate } from '../router';
import { ErrorBox, loadAllTags, Modal, StatusBadge, TagChips, TagEditor } from '../ui';
import { QuestionForm, QuestionSummary } from './Questions';
import { SessionForm } from './Sessions';

export function QuestionnairesPage() {
  const [list, setList] = useState<Questionnaire[]>([]);
  const [archived, setArchived] = useState(false);
  const [search, setSearch] = useState('');
  const [tags, setTags] = useState<Tag[]>([]);
  const [error, setError] = useState('');

  const load = () =>
    api<Questionnaire[]>(`/api/admin/questionnaires?archived=${archived ? 1 : 0}&q=${encodeURIComponent(search)}&${tagQuery(tags)}`)
      .then(setList)
      .catch((e) => setError(e.message));
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [archived, search, tags]);

  return (
    <div class="page">
      <div class="page-head">
        <h1>Kérdéssorok</h1>
        <a class="btn primary" {...linkProps('/admin/kerdessor/uj')}>
          + Új kérdéssor
        </a>
      </div>
      <div class="toolbar">
        <input type="search" placeholder="Keresés cím alapján…" value={search} onInput={(e) => setSearch((e.target as HTMLInputElement).value)} />
        <label class="check">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived((e.target as HTMLInputElement).checked)} /> Archiváltak
        </label>
      </div>
      <details class="filter-box">
        <summary>Szűrés címkére {tags.length ? `(${tags.length})` : ''}</summary>
        <TagEditor value={tags} onChange={setTags} idPrefix="qlist" />
      </details>
      <ErrorBox error={error} />
      {!list.length ? (
        <p class="empty">{search || tags.length ? 'Nincs találat.' : 'Még nincs kérdéssor.'}</p>
      ) : (
        <ul class="list">
          {list.map((q) => (
            <li class="list-item clickable" onClick={() => navigate(`/admin/kerdessor/${q.id}`)}>
              <div class="grow">
                <div class="item-title">{q.title}</div>
                <div class="muted small">
                  {q.item_count} kérdés · {q.session_count} alkalom · {q.response_count} kitöltés · módosítva: {fmtDate(q.updated_at)}
                </div>
                <TagChips tags={q.tags} />
              </div>
              <span class="chev">›</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Item = { question: Question; required: boolean };

export function QuestionnaireEditPage({ id }: { id: string }) {
  const isNew = id === 'uj';
  const [qn, setQn] = useState<Questionnaire | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<Tag[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState(false);
  const [newSession, setNewSession] = useState(false);

  function apply(q: Questionnaire) {
    setQn(q);
    setTitle(q.title);
    setDescription(q.description ?? '');
    setTags(q.tags);
    setItems(q.items.map((it) => ({ question: it, required: !!it.required })));
    setDirty(false);
  }

  useEffect(() => {
    if (!isNew)
      api<Questionnaire>(`/api/admin/questionnaires/${id}`)
        .then(apply)
        .catch((e) => setError(e.message));
  }, [id]);

  const locked = !!qn?.locked;
  const mark = () => {
    setDirty(true);
    setSaved('');
  };

  async function save() {
    setBusy(true);
    setError('');
    try {
      const body = {
        title,
        description,
        tags,
        items: items.map((i) => ({ question_id: i.question.id, required: i.required })),
      };
      const r = isNew
        ? await api<Questionnaire>('/api/admin/questionnaires', { body })
        : await api<Questionnaire>(`/api/admin/questionnaires/${id}`, { method: 'PUT', body });
      apply(r);
      loadAllTags(true);
      setSaved('Elmentve.');
      if (isNew) navigate(`/admin/kerdessor/${r.id}`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function duplicate() {
    try {
      const r = await api<Questionnaire>(`/api/admin/questionnaires/${id}/duplicate`, { method: 'POST' });
      navigate(`/admin/kerdessor/${r.id}`);
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function archive() {
    try {
      await api(`/api/admin/questionnaires/${id}/archive`, { body: { archived: !qn?.archived } });
      navigate('/admin');
    } catch (e: any) {
      setError(e.message);
    }
  }

  function move(i: number, d: number) {
    const n = [...items];
    const j = i + d;
    if (j < 0 || j >= n.length) return;
    [n[i], n[j]] = [n[j], n[i]];
    setItems(n);
    mark();
  }

  if (!isNew && !qn) return <div class="page">{error ? <ErrorBox error={error} /> : <p class="muted">Betöltés…</p>}</div>;

  return (
    <div class="page">
      <div class="page-head">
        <h1>{isNew ? 'Új kérdéssor' : title || 'Kérdéssor'}</h1>
        {!isNew && (
          <div class="actions">
            <button class="btn" onClick={duplicate}>
              Másolat készítése
            </button>
            <button class="btn ghost" onClick={archive}>
              {qn?.archived ? 'Visszaállítás' : 'Archiválás'}
            </button>
          </div>
        )}
      </div>

      <section class="card stack">
        <label>
          Cím
          <input
            value={title}
            onInput={(e) => {
              setTitle((e.target as HTMLInputElement).value);
              mark();
            }}
            placeholder="pl. Osztályfőnöki elégedettségi kérdőív"
          />
        </label>
        <label>
          Bevezető szöveg a kitöltőknek <span class="muted">(nem kötelező)</span>
          <textarea
            rows={2}
            value={description}
            onInput={(e) => {
              setDescription((e.target as HTMLTextAreaElement).value);
              mark();
            }}
          />
        </label>
        <div>
          <span class="label">Címkék</span>
          <p class="muted small">Pl. téma, tanév. Az alkalmakhoz (osztály, dátum) külön is adhatsz címkét.</p>
          <TagEditor
            value={tags}
            onChange={(t) => {
              setTags(t);
              mark();
            }}
            idPrefix="qn"
          />
        </div>
      </section>

      <section class="card">
        <div class="section-head">
          <h2>Kérdések ({items.length})</h2>
          {!locked && (
            <button class="btn" onClick={() => setPicker(true)}>
              + Kérdés hozzáadása
            </button>
          )}
        </div>
        {locked && (
          <div class="notice">
            🔒 Erre a kérdéssorra már érkezett kitöltés, ezért a kérdései nem módosíthatók (a cím, leírás és címkék igen). Ha változtatnál,
            készíts másolatot.
          </div>
        )}
        {!items.length ? (
          <p class="empty">Még nincs kérdés a sorban.</p>
        ) : (
          <ol class="items">
            {items.map((it, i) => (
              <li class="item">
                <span class="qnum">{i + 1}.</span>
                <div class="grow">
                  <div>{it.question.text}</div>
                  <QuestionSummary q={it.question} />
                </div>
                <label class="check small">
                  <input
                    type="checkbox"
                    checked={it.required}
                    disabled={locked}
                    onChange={(e) => {
                      const n = [...items];
                      n[i] = { ...it, required: (e.target as HTMLInputElement).checked };
                      setItems(n);
                      mark();
                    }}
                  />
                  Kötelező
                </label>
                {!locked && (
                  <div class="actions">
                    <button class="btn ghost icon" title="Feljebb" disabled={i === 0} onClick={() => move(i, -1)}>
                      ↑
                    </button>
                    <button class="btn ghost icon" title="Lejjebb" disabled={i === items.length - 1} onClick={() => move(i, 1)}>
                      ↓
                    </button>
                    <button
                      class="btn ghost icon"
                      title="Eltávolítás a sorból"
                      onClick={() => {
                        setItems(items.filter((_, j) => j !== i));
                        mark();
                      }}
                    >
                      ✕
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

      <div class="savebar">
        <ErrorBox error={error} />
        {saved && !dirty && <span class="ok">{saved}</span>}
        {dirty && <span class="muted">Mentetlen módosítások</span>}
        <button class="btn primary" onClick={save} disabled={busy || !title.trim() || (!dirty && !isNew)}>
          {busy ? 'Mentés…' : 'Mentés'}
        </button>
      </div>

      {!isNew && qn && (
        <section class="card">
          <div class="section-head">
            <h2>Alkalmak (QR-kódok)</h2>
            <button class="btn primary" onClick={() => setNewSession(true)} disabled={!qn.items.length || dirty} title={dirty ? 'Előbb mentsd a kérdéssort' : ''}>
              + Új alkalom
            </button>
          </div>
          <p class="muted small">Minden alkalom (pl. egy osztály egy adott napon) saját QR-kódot, PIN-t és nyitvatartási időt kap.</p>
          {!qn.sessions.length ? (
            <p class="empty">Még nincs alkalom.</p>
          ) : (
            <ul class="list">
              {qn.sessions.map((s) => (
                <li class="list-item clickable" onClick={() => navigate(`/admin/alkalom/${s.id}`)}>
                  <div class="grow">
                    <div class="item-title">
                      {s.name} <StatusBadge status={s.status} />
                    </div>
                    <div class="muted small">
                      {s.response_count} kitöltés
                      {s.has_pin && ' · PIN-nel'}
                      {s.opens_at && ` · nyit: ${fmtDate(s.opens_at)}`}
                      {s.closes_at && ` · zár: ${fmtDate(s.closes_at)}`}
                    </div>
                    <TagChips tags={s.tags} />
                  </div>
                  <span class="chev">›</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {picker && (
        <QuestionPicker
          exclude={items.map((i) => i.question.id)}
          onClose={() => setPicker(false)}
          onPick={(qs) => {
            setItems([...items, ...qs.map((q) => ({ question: q, required: false }))]);
            mark();
            setPicker(false);
          }}
        />
      )}
      {newSession && qn && (
        <Modal title="Új alkalom" onClose={() => setNewSession(false)}>
          <SessionForm
            questionnaireId={qn.id}
            onCancel={() => setNewSession(false)}
            onSaved={(s) => {
              setNewSession(false);
              navigate(`/admin/alkalom/${s.id}`);
            }}
          />
        </Modal>
      )}
    </div>
  );
}

function QuestionPicker({ exclude, onPick, onClose }: { exclude: number[]; onPick: (q: Question[]) => void; onClose: () => void }) {
  const [list, setList] = useState<Question[]>([]);
  const [filter, setFilter] = useState('');
  const [sel, setSel] = useState<number[]>([]);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    api<Question[]>('/api/admin/questions').then(setList);
  }, []);
  const shown = list.filter((q) => !exclude.includes(q.id) && q.text.toLowerCase().includes(filter.toLowerCase()));

  if (creating)
    return (
      <Modal title="Új kérdés" onClose={onClose}>
        <QuestionForm onCancel={() => setCreating(false)} onSaved={(q) => onPick([q])} />
      </Modal>
    );

  return (
    <Modal title="Kérdés hozzáadása" onClose={onClose} wide>
      <div class="toolbar">
        <input type="search" placeholder="Keresés…" value={filter} onInput={(e) => setFilter((e.target as HTMLInputElement).value)} autoFocus />
        <button class="btn" onClick={() => setCreating(true)}>
          + Új kérdés írása
        </button>
      </div>
      {!shown.length ? (
        <p class="empty">Nincs választható kérdés a kérdésbankban. Írj újat!</p>
      ) : (
        <ul class="list picker">
          {shown.map((q) => (
            <li class="list-item">
              <label class="check grow">
                <input
                  type="checkbox"
                  checked={sel.includes(q.id)}
                  onChange={() => setSel(sel.includes(q.id) ? sel.filter((x) => x !== q.id) : [...sel, q.id])}
                />
                <span>
                  {q.text}
                  <br />
                  <span class="muted small">{TYPE_LABEL[q.type]}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div class="row end">
        <button class="btn ghost" onClick={onClose}>
          Mégse
        </button>
        <button class="btn primary" disabled={!sel.length} onClick={() => onPick(sel.map((id) => list.find((q) => q.id === id)!))}>
          {sel.length ? `${sel.length} kérdés hozzáadása` : 'Hozzáadás'}
        </button>
      </div>
    </Modal>
  );
}
