import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api, ApiError, fmtDate, Question } from '../api';

/** Böngészőnként egyszer generált, véletlen azonosító (nem személyes adat). */
function getDeviceToken(): string {
  const KEY = 'qg_device';
  try {
    let t = localStorage.getItem(KEY);
    if (!t) {
      t = crypto.randomUUID();
      localStorage.setItem(KEY, t);
    }
    document.cookie = `${KEY}=${t}; path=/; max-age=31536000; SameSite=Lax`;
    return t;
  } catch {
    const m = document.cookie.match(/(?:^|; )qg_device=([^;]+)/);
    if (m) return m[1];
    const t = crypto.randomUUID();
    document.cookie = `${KEY}=${t}; path=/; max-age=31536000; SameSite=Lax`;
    return t;
  }
}

type Meta = {
  title: string;
  description: string | null;
  status: 'open' | 'not_yet' | 'closed';
  opens_at: string | null;
  closes_at: string | null;
  requiresPin: boolean;
  alreadySubmitted: boolean;
};

type Answer = string | number | number[] | undefined;

export function Fill({ code }: { code: string }) {
  const device = useMemo(getDeviceToken, []);
  const headers = { 'X-Device-Token': device };
  const draftKey = `qg_draft_${code}`;

  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [questions, setQuestions] = useState<Question[] | null>(null);
  const [startToken, setStartToken] = useState('');
  const [answers, setAnswers] = useState<Record<number, Answer>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    document.title = 'Kérdőív';
    api<Meta>(`/api/public/s/${code}`, { headers })
      .then((m) => {
        setMeta(m);
        document.title = m.title;
      })
      .catch((e) => setError(e.message));
  }, [code]);

  useEffect(() => {
    if (questions) {
      try {
        sessionStorage.setItem(draftKey, JSON.stringify(answers));
      } catch {
        /* nem baj */
      }
    }
  }, [answers]);

  async function start(e?: Event) {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ questions: Question[]; startToken: string }>(`/api/public/s/${code}/start`, {
        body: { pin },
        headers,
      });
      setQuestions(r.questions);
      setStartToken(r.startToken);
      try {
        const d = JSON.parse(sessionStorage.getItem(draftKey) || '{}');
        if (d && typeof d === 'object') setAnswers(d);
      } catch {
        /* nincs piszkozat */
      }
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 409) setMeta((m) => m && { ...m, alreadySubmitted: true });
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // PIN nélküli kérdőív: azonnal indul
  useEffect(() => {
    if (meta && meta.status === 'open' && !meta.alreadySubmitted && !meta.requiresPin && !questions) start();
  }, [meta]);

  function validate(): Record<string, string> {
    const errs: Record<string, string> = {};
    for (const q of questions ?? []) {
      const a = answers[q.id];
      const empty = a === undefined || a === '' || (Array.isArray(a) && a.length === 0);
      if (q.required && empty) errs[q.id] = 'Kötelező kérdés.';
    }
    return errs;
  }

  function scrollToFirstError(errs: Record<string, string>) {
    const first = (questions ?? []).find((q) => errs[q.id]);
    if (first) document.getElementById(`q-${first.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function submit(e: Event) {
    e.preventDefault();
    const errs = validate();
    setFieldErrors(errs);
    if (Object.keys(errs).length) {
      setError('Kérjük, válaszolj a kötelező kérdésekre.');
      scrollToFirstError(errs);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api(`/api/public/s/${code}/submit`, { body: { startToken, answers }, headers });
      try {
        sessionStorage.removeItem(draftKey);
      } catch {
        /* */
      }
      setDone(true);
      window.scrollTo(0, 0);
    } catch (err: any) {
      if (err instanceof ApiError && err.fieldErrors) {
        setFieldErrors(err.fieldErrors);
        scrollToFirstError(err.fieldErrors);
      }
      if (err instanceof ApiError && err.status === 409) {
        setDone(false);
        setQuestions(null);
        setMeta((m) => m && { ...m, alreadySubmitted: true });
      }
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const set = (id: number, v: Answer) => {
    setAnswers((a) => ({ ...a, [id]: v }));
    setFieldErrors((f) => {
      const { [id]: _, ...rest } = f;
      return rest;
    });
  };

  /* ---------- Nézetek ---------- */

  if (!meta)
    return (
      <Shell>
        {error ? <div class="notice error">{error}</div> : <p class="muted center">Betöltés…</p>}
      </Shell>
    );

  if (done)
    return (
      <Shell title={meta.title}>
        <div class="notice success big">
          <strong>Köszönjük!</strong>
          <br />A válaszaidat rögzítettük. Bezárhatod ezt az oldalt.
        </div>
      </Shell>
    );

  if (meta.alreadySubmitted)
    return (
      <Shell title={meta.title}>
        <div class="notice">Erről az eszközről már beküldték ezt a kérdőívet. Köszönjük a részvételt!</div>
      </Shell>
    );

  if (meta.status === 'not_yet')
    return (
      <Shell title={meta.title}>
        <div class="notice">A kérdőív még nem nyílt meg.{meta.opens_at && <> Megnyitás: {fmtDate(meta.opens_at)}</>}</div>
      </Shell>
    );

  if (meta.status === 'closed')
    return (
      <Shell title={meta.title}>
        <div class="notice">Ez a kérdőív már lezárult.</div>
      </Shell>
    );

  if (!questions)
    return (
      <Shell title={meta.title}>
        {meta.description && <p class="desc">{meta.description}</p>}
        {meta.requiresPin ? (
          <form class="card pin-form" onSubmit={start}>
            <label for="pin">Add meg a PIN-kódot</label>
            <input
              id="pin"
              class="pin-input"
              inputMode="text"
              autoComplete="one-time-code"
              autoCapitalize="characters"
              value={pin}
              onInput={(e) => setPin((e.target as HTMLInputElement).value)}
              autoFocus
            />
            {error && <div class="notice error">{error}</div>}
            <button class="btn primary big" disabled={busy || !pin.trim()}>
              {busy ? 'Ellenőrzés…' : 'Kezdés'}
            </button>
          </form>
        ) : error ? (
          <div class="notice error">{error}</div>
        ) : (
          <p class="muted center">Betöltés…</p>
        )}
      </Shell>
    );

  return (
    <Shell title={meta.title}>
      {meta.description && <p class="desc">{meta.description}</p>}
      <form ref={formRef} onSubmit={submit} noValidate>
        {questions.map((q, i) => (
          <fieldset key={q.id} id={`q-${q.id}`} class={`card question ${fieldErrors[q.id] ? 'has-error' : ''}`}>
            <legend>
              <span class="qnum">{i + 1}.</span> {q.text}
              {q.required && <span class="req" title="Kötelező"> *</span>}
            </legend>
            {q.help && <p class="help">{q.help}</p>}
            <QuestionInput q={q} value={answers[q.id]} onChange={(v) => set(q.id, v)} />
            {fieldErrors[q.id] && <div class="field-error">{fieldErrors[q.id]}</div>}
          </fieldset>
        ))}
        {error && <div class="notice error">{error}</div>}
        <button class="btn primary big full" disabled={busy}>
          {busy ? 'Küldés…' : 'Beküldés'}
        </button>
        <p class="muted center small">A kitöltés névtelen. A <span class="req">*</span> a kötelező kérdéseket jelöli.</p>
      </form>
    </Shell>
  );
}

function Shell({ title, children }: { title?: string; children: any }) {
  return (
    <div class="fill">
      {title && <h1>{title}</h1>}
      {children}
    </div>
  );
}

function QuestionInput({ q, value, onChange }: { q: Question; value: Answer; onChange: (v: Answer) => void }) {
  if (q.type === 'text')
    return (
      <textarea
        rows={4}
        maxLength={5000}
        value={(value as string) ?? ''}
        onInput={(e) => onChange((e.target as HTMLTextAreaElement).value)}
        placeholder="Írd ide a válaszod…"
      />
    );

  if (q.type === 'scale') {
    const vals: number[] = [];
    for (let v = q.scale_min!; v <= q.scale_max!; v++) vals.push(v);
    return (
      <div class="scale">
        <div class="scale-buttons" role="radiogroup" style={{ gridTemplateColumns: `repeat(${Math.min(vals.length, 11)}, 1fr)` }}>
          {vals.map((v) => (
            <button
              type="button"
              role="radio"
              aria-checked={value === v}
              class={`scale-btn ${value === v ? 'selected' : ''}`}
              onClick={() => onChange(value === v ? undefined : v)}
            >
              {v}
            </button>
          ))}
        </div>
        {(q.scale_min_label || q.scale_max_label) && (
          <div class="scale-labels">
            <span>{q.scale_min_label}</span>
            <span>{q.scale_max_label}</span>
          </div>
        )}
      </div>
    );
  }

  // feleletválasztós
  const selected: number[] = Array.isArray(value) ? value : typeof value === 'number' ? [value] : [];
  return (
    <div class="choices">
      {q.multiple && <p class="help">Több válasz is megjelölhető.</p>}
      {q.options.map((opt, i) => {
        const checked = selected.includes(i);
        return (
          <label class={`choice ${checked ? 'selected' : ''}`}>
            <input
              type={q.multiple ? 'checkbox' : 'radio'}
              name={`q${q.id}`}
              checked={checked}
              onChange={() => {
                if (q.multiple) onChange(checked ? selected.filter((x) => x !== i) : [...selected, i]);
                else onChange(i);
              }}
            />
            <span>{opt}</span>
          </label>
        );
      })}
    </div>
  );
}
