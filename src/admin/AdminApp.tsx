import { useEffect, useState } from 'preact/hooks';
import { api } from '../api';
import { linkProps, usePath } from '../router';
import { ErrorBox } from '../ui';
import { QuestionnaireEditPage, QuestionnairesPage } from './Questionnaires';
import { QuestionsPage } from './Questions';
import { ResultsPage } from './Results';
import { SessionPage } from './Sessions';

export function AdminApp() {
  const [auth, setAuth] = useState<boolean | null>(null);
  const path = usePath();

  useEffect(() => {
    api<{ admin: boolean }>('/api/auth/me').then((r) => setAuth(r.admin), () => setAuth(false));
    const h = () => setAuth(false);
    window.addEventListener('qg-unauthorized', h);
    return () => window.removeEventListener('qg-unauthorized', h);
  }, []);

  useEffect(() => {
    document.title = 'Kérdőív admin';
  }, []);

  if (auth === null) return <p class="muted center">Betöltés…</p>;
  if (!auth) return <Login onOk={() => setAuth(true)} />;

  let page;
  let m;
  if ((m = path.match(/^\/admin\/kerdessor\/([^/]+)$/))) page = <QuestionnaireEditPage id={m[1]} key={m[1]} />;
  else if ((m = path.match(/^\/admin\/alkalom\/(\d+)$/))) page = <SessionPage id={m[1]} key={m[1]} />;
  else if (path === '/admin/kerdesek') page = <QuestionsPage />;
  else if (path === '/admin/eredmenyek') page = <ResultsPage />;
  else page = <QuestionnairesPage />;

  const nav = (href: string, label: string, match: (p: string) => boolean) => (
    <a {...linkProps(href)} class={match(path) ? 'active' : ''}>
      {label}
    </a>
  );

  return (
    <div class="admin">
      <header class="topbar no-print">
        <span class="brand">Kérdőív</span>
        <nav>
          {nav('/admin', 'Kérdéssorok', (p) => p === '/admin' || p.startsWith('/admin/kerdessor') || p.startsWith('/admin/alkalom'))}
          {nav('/admin/kerdesek', 'Kérdésbank', (p) => p === '/admin/kerdesek')}
          {nav('/admin/eredmenyek', 'Eredmények', (p) => p === '/admin/eredmenyek')}
        </nav>
        <button
          class="btn ghost small"
          onClick={async () => {
            await api('/api/auth/logout', { method: 'POST' });
            setAuth(false);
          }}
        >
          Kilépés
        </button>
      </header>
      <main>{page}</main>
    </div>
  );
}

function Login({ onOk }: { onOk: () => void }) {
  const [pw, setPw] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/login', { body: { password: pw } });
      onOk();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div class="login">
      <form class="card stack" onSubmit={submit}>
        <h1>Kérdőív admin</h1>
        <label>
          Jelszó
          <input type="password" value={pw} onInput={(e) => setPw((e.target as HTMLInputElement).value)} autoFocus autoComplete="current-password" />
        </label>
        <ErrorBox error={error} />
        <button class="btn primary" disabled={busy || !pw}>
          {busy ? 'Belépés…' : 'Belépés'}
        </button>
      </form>
    </div>
  );
}
