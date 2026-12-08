import { useEffect, useState } from 'preact/hooks';
import { api, fmtDate, Questionnaire, SessionInfo, Tag, tagQuery } from '../api';
import { linkProps } from '../router';
import { ErrorBox, StatusBadge, TagChips, TagEditor } from '../ui';

type SummaryData = {
  response_count: number;
  questions: {
    id: number;
    type: 'text' | 'choice' | 'scale';
    text: string;
    options: string[];
    multiple: boolean;
    answered: number;
    counts?: number[] | Record<string, number>;
    average?: number | null;
    texts?: string[];
  }[];
};

/** Kérdésenkénti összesítés (egyszerű sávdiagramokkal). */
export function Summary({ query }: { query: string }) {
  const [data, setData] = useState<SummaryData | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setError('');
    api<SummaryData>(`/api/admin/summary?${query}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [query]);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <p class="muted">Betöltés…</p>;
  if (!data.response_count) return <p class="empty">Még nincs kitöltés.</p>;
  return (
    <div class="summary">
      {data.questions.map((q, i) => (
        <div class="sum-q">
          <h3>
            {i + 1}. {q.text}
          </h3>
          <p class="muted small">
            {q.answered} válaszadó
            {q.type === 'scale' && q.average != null && (
              <>
                {' '}
                · átlag: <b>{q.average.toLocaleString('hu-HU', { maximumFractionDigits: 2 })}</b>
              </>
            )}
            {q.multiple && ' · több válasz is jelölhető volt'}
          </p>
          {q.type === 'choice' && <Bars labels={q.options} counts={q.counts as number[]} total={q.answered} />}
          {q.type === 'scale' && (
            <Bars
              labels={Object.keys(q.counts as Record<string, number>)}
              counts={Object.values(q.counts as Record<string, number>)}
              total={q.answered}
            />
          )}
          {q.type === 'text' &&
            (q.texts?.length ? (
              <details>
                <summary>{q.texts.length} szöveges válasz</summary>
                <ul class="texts">
                  {q.texts.map((t) => (
                    <li>{t}</li>
                  ))}
                </ul>
              </details>
            ) : (
              <p class="muted small">Nincs szöveges válasz.</p>
            ))}
        </div>
      ))}
    </div>
  );
}

function Bars({ labels, counts, total }: { labels: string[]; counts: number[]; total: number }) {
  return (
    <div class="bars">
      {labels.map((l, i) => {
        const pct = total ? (counts[i] / total) * 100 : 0;
        return (
          <div class="bar-row">
            <span class="bar-label">{l}</span>
            <span class="bar-track">
              <span class="bar-fill" style={{ width: `${pct}%` }} />
            </span>
            <span class="bar-val">
              {counts[i]} <span class="muted">({Math.round(pct)}%)</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function ResultsPage() {
  const [questionnaires, setQuestionnaires] = useState<Questionnaire[]>([]);
  const [qid, setQid] = useState('');
  const [tags, setTags] = useState<Tag[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [error, setError] = useState('');
  const [showSummary, setShowSummary] = useState(false);

  useEffect(() => {
    Promise.all([api<Questionnaire[]>('/api/admin/questionnaires'), api<Questionnaire[]>('/api/admin/questionnaires?archived=1')]).then(
      ([a, b]) => setQuestionnaires([...a, ...b])
    );
  }, []);

  const params = [
    qid && `questionnaire_id=${qid}`,
    from && `from=${from}`,
    to && `to=${to}`,
    search && `q=${encodeURIComponent(search)}`,
    tagQuery(tags),
  ]
    .filter(Boolean)
    .join('&');

  useEffect(() => {
    setShowSummary(false);
    const t = setTimeout(
      () =>
        api<SessionInfo[]>(`/api/admin/sessions?${params}`)
          .then(setSessions)
          .catch((e) => setError(e.message)),
      200
    );
    return () => clearTimeout(t);
  }, [params]);

  const total = sessions.reduce((n, s) => n + s.response_count, 0);
  const single = new Set(sessions.map((s) => s.questionnaire_id)).size === 1;

  return (
    <div class="page">
      <div class="page-head">
        <h1>Eredmények</h1>
      </div>
      <section class="card stack">
        <div class="grid2">
          <label>
            Kérdéssor
            <select value={qid} onChange={(e) => setQid((e.target as HTMLSelectElement).value)}>
              <option value="">Mind</option>
              {questionnaires.map((q) => (
                <option value={q.id}>
                  {q.title}
                  {q.archived ? ' (archivált)' : ''}
                </option>
              ))}
            </select>
          </label>
          <label>
            Keresés alkalom nevében
            <input type="search" value={search} onInput={(e) => setSearch((e.target as HTMLInputElement).value)} />
          </label>
          <label>
            Dátumtól
            <input type="date" value={from} onInput={(e) => setFrom((e.target as HTMLInputElement).value)} />
          </label>
          <label>
            Dátumig
            <input type="date" value={to} onInput={(e) => setTo((e.target as HTMLInputElement).value)} />
          </label>
        </div>
        <div>
          <span class="label">Címkék (mindegyiknek egyeznie kell)</span>
          <TagEditor value={tags} onChange={setTags} idPrefix="res" />
        </div>
      </section>
      <ErrorBox error={error} />

      <div class="section-head">
        <h2>
          {sessions.length} alkalom · {total} kitöltés
        </h2>
        {single && total > 0 && (
          <div class="actions">
            <button class="btn" onClick={() => setShowSummary(!showSummary)}>
              {showSummary ? 'Összesítés elrejtése' : 'Összesítés'}
            </button>
            <a class="btn primary" href={`/api/admin/export.csv?${params || `questionnaire_id=${sessions[0].questionnaire_id}`}`}>
              CSV export
            </a>
          </div>
        )}
      </div>
      {!single && sessions.length > 0 && <p class="muted small">Összesítéshez és exporthoz válassz ki egy kérdéssort.</p>}

      {showSummary && single && (
        <section class="card">
          <Summary query={params || `questionnaire_id=${sessions[0].questionnaire_id}`} />
        </section>
      )}

      {!sessions.length ? (
        <p class="empty">Nincs a szűrésnek megfelelő alkalom.</p>
      ) : (
        <ul class="list">
          {sessions.map((s) => (
            <li class="list-item">
              <div class="grow">
                <a class="item-title" {...linkProps(`/admin/alkalom/${s.id}`)}>
                  {s.name}
                </a>{' '}
                <StatusBadge status={s.status} />
                <div class="muted small">
                  {s.questionnaire_title} · {fmtDate(s.opens_at || s.created_at)} · <b>{s.response_count}</b> kitöltés
                </div>
                <TagChips tags={[...(s.questionnaire_tags ?? []), ...s.tags]} onClick={(t) => !tags.some((x) => x.key === t.key && x.value === t.value) && setTags([...tags, t])} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
