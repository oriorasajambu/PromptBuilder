import type { ReactNode } from 'react';
import { NavLink, useParams } from 'react-router';
import type { Me } from '../../../shared/api';
import { Page } from '../../ui/Layout';
import { ContentPage } from './ContentPage';
import { ImagesPage } from './ImagesPage';
import { UsersPage } from './UsersPage';

const TABS = [
  { to: '/admin/users', label: 'Users' },
  { to: '/admin/content', label: 'Content' },
  { to: '/admin/images', label: 'Images' },
];

export default function AdminPages({ me, missing }: { me: Me; missing: ReactNode }) {
  const { page } = useParams();
  const content = page === 'users' ? <UsersPage me={me} /> : page === 'content' ? <ContentPage /> : page === 'images' ? <ImagesPage /> : null;
  if (!content) return missing;
  return (
    <Page>
      <nav aria-label="Admin" className="mb-5 flex flex-wrap gap-1">
        {TABS.map(({ to, label }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `inline-flex min-h-11 items-center border-b-3 px-3.5 no-underline ${isActive ? 'border-accent font-bold' : 'border-transparent font-medium'}`
            }
          >
            {label}
          </NavLink>
        ))}
      </nav>
      {content}
    </Page>
  );
}
