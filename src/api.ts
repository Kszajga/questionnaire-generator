export type Tag = { key: string; value: string };
export type QType = 'text' | 'choice' | 'scale';

export type Question = {
  id: number;
  type: QType;
  text: string;
  help: string | null;
  options: string[];
  multiple: boolean;
  scale_min: number | null;
  scale_max: number | null;
  scale_min_label: string | null;
  scale_max_label: string | null;
  archived?: boolean;
  used_count?: number;
  locked?: boolean;
  required?: boolean;
};

export type SessionInfo = {
  id: number;
  questionnaire_id: number;
  code: string;
  name: string;
  pin: string | null;
  has_pin: boolean;
  opens_at: string | null;
  closes_at: string | null;
  closed: boolean;
  status: 'open' | 'not_yet' | 'closed';
  response_count: number;
  created_at: string;
  tags: Tag[];
  questionnaire_title?: string;
  questionnaire_tags?: Tag[];
};

export type Questionnaire = {
  id: number;
  title: string;
  description: string | null;
  archived: boolean;
  locked: boolean;
  tags: Tag[];
  items: Question[];
  sessions: SessionInfo[];
  item_count?: number;
  session_count?: number;
  response_count?: number;
  updated_at: string;
};

export class ApiError extends Error {
  constructor(public status: number, message: string, public fieldErrors?: Record<string, string>) {
    super(message);
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers: { ...(opts.body !== undefined || (opts.method && opts.method !== 'GET') ? { 'Content-Type': 'application/json' } : {}), ...opts.headers },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : opts.method && opts.method !== 'GET' ? '{}' : undefined,
    credentials: 'same-origin',
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* nem JSON */
  }
  if (!res.ok) {
    if (res.status === 401 && path.startsWith('/api/admin/')) window.dispatchEvent(new Event('qg-unauthorized'));
    throw new ApiError(res.status, data?.error || `Hiba (${res.status})`, data?.fieldErrors);
  }
  return data as T;
}

export function tagQuery(tags: Tag[]): string {
  return tags.map((t) => `tag=${encodeURIComponent(`${t.key}=${t.value}`)}`).join('&');
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('hu-HU', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** ISO -> datetime-local input érték (helyi idő) */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(v: string): string | null {
  return v ? new Date(v).toISOString() : null;
}

export const TYPE_LABEL: Record<QType, string> = {
  text: 'Szabadszavas',
  choice: 'Feleletválasztós',
  scale: 'Skála',
};

export const STATUS_LABEL = { open: 'Nyitva', not_yet: 'Még nem nyílt meg', closed: 'Lezárva' } as const;

export function fillUrl(code: string): string {
  return `${location.origin}/k/${code}`;
}
