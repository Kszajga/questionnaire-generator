import { render } from 'preact';
import { AdminApp } from './admin/AdminApp';
import { Fill } from './fill/Fill';
import { usePath } from './router';
import './styles.css';

function App() {
  const path = usePath();
  const m = path.match(/^\/k\/([a-z0-9]+)\/?$/);
  if (m) return <Fill code={m[1]} />;
  if (path.startsWith('/admin')) return <AdminApp />;
  if (path === '/' || path === '') {
    history.replaceState(null, '', '/admin');
    return <AdminApp />;
  }
  return (
    <div class="fill">
      <div class="notice">Az oldal nem található. Ellenőrizd a linket vagy olvasd be újra a QR-kódot.</div>
    </div>
  );
}

render(<App />, document.getElementById('app')!);
