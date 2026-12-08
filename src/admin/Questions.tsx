import { useEffect, useState } from 'preact/hooks';
import { api, QType, Question, TYPE_LABEL } from '../api';
import { ErrorBox, Modal } from '../ui';

const EMPTY: Partial<Question> = {
  type: 'choice',
  text: '',
  help: '',
  options: ['', ''],
  multiple: false,
  scale_min: 1,
  scale_max: 5,
  scale_min_label: '',
  scale_max_label: '',
};

/** Kérdés létrehozása / szerkesztése. onSaved az elmentett kérdéssel tér vissza. */
export function QuestionForm({ initial, onSaved, onCancel }: { initial?: Question; onSaved: (q: Question) => void; onCancel: () => void }) {
  const [q, setQ] = useState<Partial<Question>>(initial ? { ...EMPTY, ...initial, options: initial.options.length ? initial.options : ['', ''] } : EMPTY);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const upd = (patch: Partial<Question>) => setQ((x) => ({ ...x, ...patch }));
  const opts = q.options ?? [];

  async function save(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload = { ...q, options: opts.map((o) => o.trim()).filter(Boolean) };
      const saved = initial
        ? await api<Question>(`/api/admin/questions/${initial.id}`, { method: 'PUT', body: payload })
        : await api<Question>('/api/admin/questions', { body: payload });
      onSaved(saved);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} class="stack">
      <label>
        Típus
        <div class="segmented">
          {(['choice', 'scale', 'text'] as QType[]).map((t) => (
            <button type="button" class={q.type === t ? 'active' : ''} onClick={() => upd({ type: t })}>
              {TYPE_LABEL[t]}
            </button>
          ))}
        </div>
      </label>
      <label>
        Kérdés szövege
        <textarea rows={2} value={q.text} onInput={(e) => upd({ text: (e.target as HTMLTextAreaElement).value })} required autoFocus />
      </label>
      <label>
        Segítő szöveg <span class="muted">(nem kötelező)</span>
        <input value={q.help ?? ''} onInput={(e) => upd({ help: (e.target as HTMLInputElement).value })} />
      </label>

      {q.type === 'choice' && (
        <div class="stack-sm">
          <span class="label">Válaszlehetőségek</span>
          {opts.map((o, i) => (
            <div class="row">
              <input
                value={o}
                placeholder={`${i + 1}. lehetőség`}
                onInput={(e) => {
                  const n = [...opts];
                  n[i] = (e.target as HTMLInputElement).value;
                  upd({ options: n });
                }}
              />
              <button type="button" class="btn ghost icon" title="Feljebb" disabled={i === 0} onClick={() => upd({ options: swap(opts, i, i - 1) })}>
                ↑
              </button>
              <button type="button" class="btn ghost icon" title="Lejjebb" disabled={i === opts.length - 1} onClick={() => upd({ options: swap(opts, i, i + 1) })}>
                ↓
              </button>
              <button type="button" class="btn ghost icon" title="Törlés" disabled={opts.length <= 2} onClick={() => upd({ options: opts.filter((_, j) => j !== i) })}>
                ✕
              </button>
            </div>
          ))}
          <div class="row">
            <button type="button" class="btn" onClick={() => upd({ options: [...opts, ''] })}>
              + Lehetőség
            </button>
            <label class="check">
              <input type="checkbox" checked={!!q.multiple} onChange={(e) => upd({ multiple: (e.target as HTMLInputElement).checked })} />
              Több válasz is bejelölhető
            </label>
          </div>
        </div>
      )}

      {q.type === 'scale' && (
        <div class="grid2">
          <label>
            Legkisebb érték
            <input type="number" value={q.scale_min ?? 1} onInput={(e) => upd({ scale_min: Number((e.target as HTMLInputElement).value) })} />
          </label>
          <label>
            Legnagyobb érték
            <input type="number" value={q.scale_max ?? 5} onInput={(e) => upd({ scale_max: Number((e.target as HTMLInputElement).value) })} />
          </label>
          <label>
            Felirat a legkisebbhez <span class="muted">(pl. Egyáltalán nem)</span>
            <input value={q.scale_min_label ?? ''} onInput={(e) => upd({ scale_min_label: (e.target as HTMLInputElement).value })} />
          </label>
          <label>
            Felirat a legnagyobbhoz <span class="muted">(pl. Teljes mértékben)</span>
            <input value={q.scale_max_label ?? ''} onInput={(e) => upd({ scale_max_label: (e.target as HTMLInputElement).value })} />
          </label>
        </div>
      )}

      <ErrorBox error={error} />
      <div class="row end">
        <button type="button" class="btn ghost" onClick={onCancel}>
          Mégse
        </button>
        <button class="btn primary" disabled={busy}>
          {busy ? 'Mentés…' : 'Mentés'}
        </button>
      </div>
    </form>
  );
}

function swap<T>(arr: T[], i: number, j: number): T[] {
  const n = [...arr];
  [n[i], n[j]] = [n[j], n[i]];
  return n;
}

export function QuestionSummary({ q }: { q: Question }) {
  return (
    <span class="muted small">
      {TYPE_LABEL[q.type]}
      {q.type === 'choice' && ` · ${q.options.length} lehetőség${q.multiple ? ' · több válasz' : ''}`}
      {q.type === 'scale' && ` · ${q.scale_min}–${q.scale_max}`}
    </span>
  );
}

export function QuestionsPage() {
  const [list, setList] = useState<Question[]>([]);
  const [archived, setArchived] = useState(false);
  const [filter, setFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState<'' | QType>('');
  const [editing, setEditing] = useState<Question | 'new' | null>(null);
  const [error, setError] = useState('');

  const load = () =>
    api<Question[]>(`/api/admin/questions?archived=${archived ? 1 : 0}`)
      .then(setList)
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, [archived]);

  async function act(fn: () => Promise<unknown>) {
    setError('');
    try {
      await fn();
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  }

  const shown = list.filter((q) => (!typeFilter || q.type === typeFilter) && q.text.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div class="page">
      <div class="page-head">
        <h1>Kérdésbank</h1>
        <button class="btn primary" onClick={() => setEditing('new')}>
          + Új kérdés
        </button>
      </div>
      <div class="toolbar">
        <input type="search" placeholder="Keresés a kérdések között…" value={filter} onInput={(e) => setFilter((e.target as HTMLInputElement).value)} />
        <select value={typeFilter} onChange={(e) => setTypeFilter((e.target as HTMLSelectElement).value as any)}>
          <option value="">Minden típus</option>
          {Object.entries(TYPE_LABEL).map(([k, v]) => (
            <option value={k}>{v}</option>
          ))}
        </select>
        <label class="check">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived((e.target as HTMLInputElement).checked)} /> Archiváltak
        </label>
      </div>
      <ErrorBox error={error} />
      {!shown.length ? (
        <p class="empty">{list.length ? 'Nincs a szűrésnek megfelelő kérdés.' : 'Még nincs kérdés. Hozd létre az elsőt!'}</p>
      ) : (
        <ul class="list">
          {shown.map((q) => (
            <li class="list-item">
              <div class="grow">
                <div class="item-title">{q.text}</div>
                <QuestionSummary q={q} />
                <span class="muted small">
                  {' '}
                  · {q.used_count ? `${q.used_count} kérdéssorban` : 'nincs használatban'}
                  {q.locked && ' · 🔒 már van rá válasz'}
                </span>
              </div>
              <div class="actions">
                <button class="btn small" onClick={() => setEditing(q)} disabled={q.locked} title={q.locked ? 'Válasz már érkezett rá – készíts másolatot' : ''}>
                  Szerkesztés
                </button>
                <button class="btn small" onClick={() => act(() => api(`/api/admin/questions/${q.id}/duplicate`, { method: 'POST' }))}>
                  Másolat
                </button>
                <button class="btn small ghost" onClick={() => act(() => api(`/api/admin/questions/${q.id}/archive`, { body: { archived: !archived } }))}>
                  {archived ? 'Visszaállítás' : 'Archiválás'}
                </button>
                {!q.used_count && (
                  <button
                    class="btn small ghost danger"
                    onClick={() => confirm('Biztosan törlöd a kérdést?') && act(() => api(`/api/admin/questions/${q.id}`, { method: 'DELETE' }))}
                  >
                    Törlés
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <Modal title={editing === 'new' ? 'Új kérdés' : 'Kérdés szerkesztése'} onClose={() => setEditing(null)}>
          <QuestionForm
            initial={editing === 'new' ? undefined : editing}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              load();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
