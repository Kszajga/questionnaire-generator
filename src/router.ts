import { useEffect, useState } from 'preact/hooks';

export function navigate(path: string) {
  if (path === location.pathname + location.search) return;
  history.pushState(null, '', path);
  window.dispatchEvent(new Event('qg-navigate'));
  window.scrollTo(0, 0);
}

export function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const h = () => setPath(location.pathname);
    window.addEventListener('popstate', h);
    window.addEventListener('qg-navigate', h);
    return () => {
      window.removeEventListener('popstate', h);
      window.removeEventListener('qg-navigate', h);
    };
  }, []);
  return path;
}

/** <a> belső navigációhoz */
export function linkProps(path: string) {
  return {
    href: path,
    onClick: (e: MouseEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      navigate(path);
    },
  };
}
