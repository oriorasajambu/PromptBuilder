import { useEffect, useState } from 'react';

export type Theme = 'dark' | 'light';
const KEY = 'promptbuilder:theme';

function savedTheme(): Theme | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'dark' || value === 'light' ? value : null;
  } catch {
    return null; // Storage can be blocked.
  }
}

const darkQuery = () => window.matchMedia('(prefers-color-scheme: dark)');

/** Follows the system until the person picks a theme. */
export function useTheme() {
  const [choice, setChoice] = useState<Theme | null>(savedTheme);
  const [systemDark, setSystemDark] = useState(() => darkQuery().matches);
  const theme: Theme = choice ?? (systemDark ? 'dark' : 'light');

  useEffect(() => {
    const query = darkQuery();
    const update = () => setSystemDark(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const toggle = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    setChoice(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // The choice still applies until the page is closed.
    }
  };
  return { theme, toggle };
}
