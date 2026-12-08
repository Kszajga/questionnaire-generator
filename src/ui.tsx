import { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { api, Tag } from './api';

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', h);
      document.body.style.overflow = '';
    };
  }, []);
  return (
    <div class="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div class={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div class="modal-head">
          <h2>{title}</h2>
          <button class="btn ghost icon" onClick={onClose} aria-label="Bezárás">
            ✕
          </button>
        </div>
        <div class="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function TagChips({ tags, onRemove, onClick }: { tags: Tag[]; onRemove?: (i: number) => void; onClick?: (t: Tag) => void }) {
  if (!tags.length) return null;
  return (
    <span class="chips">
      {tags.map((t, i) => (
        <span class={`chip ${onClick ? 'clickable' : ''}`} onClick={onClick ? () => onClick(t) : undefined}>
          <b>{t.key}</b>: {t.value}
          {onRemove && (
            <button type="button" class="chip-x" onClick={() => onRemove(i)} aria-label="Címke törlése">
              ×
            </button>
          )}
        </span>
      ))}
    </span>
  );
}

let tagCache: Promise<Tag[]> | null = null;
export function loadAllTags(refresh = false): Promise<Tag[]> {
  if (!tagCache || refresh) tagCache = api<Tag[]>('/api/admin/tags').catch(() => []);
  return tagCache;
}

const SUGGESTED_KEYS = ['iskola', 'osztály', 'évfolyam', 'tanév', 'év', 'dátum', 'téma'];

/** Kulcs–érték címkék szerkesztése, a meglévő címkék felajánlásával. */
export function TagEditor({ value, onChange, idPrefix }: { value: Tag[]; onChange: (t: Tag[]) => void; idPrefix: string }) {
  const [all, setAll] = useState<Tag[]>([]);
  const [key, setKey] = useState('');
  const [val, setVal] = useState('');
  useEffect(() => {
    loadAllTags().then(setAll);
  }, []);
  const keys = [...new Set([...SUGGESTED_KEYS, ...all.map((t) => t.key)])];
  const values = [...new Set(all.filter((t) => t.key === key.trim()).map((t) => t.value))];
  function add() {
    const k = key.trim();
    const v = val.trim();
    if (!k || !v) return;
    if (!value.some((t) => t.key === k && t.value === v)) onChange([...value, { key: k, value: v }]);
    setVal('');
  }
  return (
    <div class="tag-editor">
      <TagChips tags={value} onRemove={(i) => onChange(value.filter((_, j) => j !== i))} />
      <div class="tag-add">
        <input
          list={`${idPrefix}-keys`}
          placeholder="Kulcs (pl. osztály)"
          value={key}
          onInput={(e) => setKey((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
        />
        <input
          list={`${idPrefix}-values`}
          placeholder="Érték (pl. 7.b)"
          value={val}
          onInput={(e) => setVal((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
        />
        <button type="button" class="btn" onClick={add} disabled={!key.trim() || !val.trim()}>
          + Címke
        </button>
        <datalist id={`${idPrefix}-keys`}>
          {keys.map((k) => (
            <option value={k} />
          ))}
        </datalist>
        <datalist id={`${idPrefix}-values`}>
          {values.map((v) => (
            <option value={v} />
          ))}
        </datalist>
      </div>
    </div>
  );
}

export function ErrorBox({ error }: { error: string }) {
  return error ? <div class="notice error">{error}</div> : null;
}

export function StatusBadge({ status }: { status: 'open' | 'not_yet' | 'closed' }) {
  const label = { open: 'Nyitva', not_yet: 'Még nem nyílt meg', closed: 'Lezárva' }[status];
  return <span class={`badge ${status}`}>{label}</span>;
}
