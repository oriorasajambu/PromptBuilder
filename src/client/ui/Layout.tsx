import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import type { Me } from '../../shared/api';
import { api } from '../api';
import { useSwitchUser } from '../api/queries';
import { clearDrafts } from '../builder/draft';
import { clearGeneratorState } from '../generator/storage';
import { DemoNotice } from '../demo/DemoNotice';
import type { useTheme } from '../theme';
import { Button, ButtonLink, IconButton } from './controls';
import { Icon } from './Icon';

export const Logo = () => (
  <span className="text-xl font-bold tracking-tight">
    Prompt<span className="text-accent">Builder</span>
  </span>
);

const LINKS = [
  { to: '/', label: 'Builder' },
  { to: '/prompts', label: 'Prompts' },
  { to: '/characters', label: 'Characters' },
  { to: '/generator', label: 'Generator' },
];

export function Layout({ me, theme }: { me: Me; theme: ReturnType<typeof useTheme> }) {
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const previous = useRef(pathname);
  useEffect(() => {
    // Keyboard and screen reader users continue at the new page, not at the link they followed.
    if (previous.current !== pathname) main.current?.focus({ preventScroll: true });
    previous.current = pathname;
  }, [pathname]);

  const pages = me.role === 'admin' ? [...LINKS, { to: '/admin', label: 'Admin' }] : LINKS;
  const links = pages.map(({ to, label }) => (
    <NavLink
      key={to}
      to={to}
      end={to === '/'}
      className={({ isActive }) =>
        `inline-flex min-h-11 items-center rounded-control px-3.5 no-underline ${isActive ? 'bg-raised font-bold' : 'font-medium'}`
      }
    >
      {label}
    </NavLink>
  ));

  return (
    <div className="min-h-dvh">
      <DemoNotice />
      <header className="flex items-center gap-x-7 border-b border-divider bg-panel py-2.5 pr-2 pl-4 sm:px-6">
        <Logo />
        <nav aria-label="Main" className="hidden flex-1 gap-1 md:flex">
          {links}
        </nav>
        <div className="ml-auto flex items-center">
          <IconButton label={theme.theme === 'dark' ? 'Use light theme' : 'Use dark theme'} onClick={theme.toggle}>
            <Icon name={theme.theme === 'dark' ? 'sun' : 'moon'} />
          </IconButton>
          <div className="hidden md:block">
            <Button variant="plain" popoverTarget="account-menu" className="max-w-48">
              <span className="truncate">{me.name}</span>
              <Icon name="down" size={16} />
            </Button>
          </div>
          <IconButton label="Open menu" popoverTarget="account-menu" className="md:hidden">
            <Icon name="menu" size={22} />
          </IconButton>
        </div>
      </header>
      <AccountMenu key={pathname} me={me} links={links} />
      <main ref={main} tabIndex={-1} className="outline-none">
        <Outlet />
      </main>
    </div>
  );
}

/** Remounted on every page change, which also closes it. */
function AccountMenu({ me, links }: { me: Me; links: React.ReactNode }) {
  const switchUser = useSwitchUser();
  const signOut = useMutation({
    mutationFn: () => api.signOut(),
    onSuccess: () => {
      clearDrafts(me.id);
      clearGeneratorState(me.id);
      switchUser(null);
    },
  });
  return (
    <div
      id="account-menu"
      popover="auto"
      onBeforeToggle={(event) => {
        // The header moves down when a notice is shown above it.
        const header = document.querySelector('header');
        if (header) event.currentTarget.style.top = `${header.getBoundingClientRect().bottom}px`;
      }}
      className="fixed inset-auto right-3 w-60 rounded-panel border border-divider bg-panel p-2 text-ink shadow-xl sm:right-6"
    >
      <p className="truncate px-4 py-1.5 text-sm text-muted">{me.email}</p>
      <nav aria-label="Pages" className="grid md:hidden">
        {links}
      </nav>
      <ButtonLink to="/account" variant="plain" className="w-full justify-start">
        Account
      </ButtonLink>
      <Button variant="plain" className="w-full justify-start" onClick={() => signOut.mutate()} disabled={signOut.isPending}>
        Sign out
      </Button>
    </div>
  );
}

export function PageHead({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-3">
      <title>{`${title} · PromptBuilder`}</title>
      <div className="flex-[1_1_280px]">
        <h1 className="text-[28px] leading-tight font-bold">{title}</h1>
        <p className="mt-1 text-muted">{text}</p>
      </div>
      {children}
    </div>
  );
}
export const Page = ({ children }: { children: React.ReactNode }) => (
  <div className="mx-auto max-w-[1240px] px-4 pt-7 pb-12 sm:px-6">{children}</div>
);
