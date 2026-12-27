import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { errorMessage } from './api';
import { useAsleep, useMe } from './api/queries';
import { AccountPage, ForgotPasswordPage, SetPasswordPage, SignInPage } from './pages/account';
import { BuilderPage } from './pages/BuilderPage';
import { CharactersPage } from './pages/CharactersPage';
import { GeneratorPage } from './pages/GeneratorPage';
import { PromptsPage } from './pages/PromptsPage';
import { useTheme } from './theme';
import { Button, ButtonLink, LoadFailed, Loading } from './ui/controls';
import { Layout, Logo, Page } from './ui/Layout';

// Few people need these pages, so they load separately.
const AdminPages = lazy(() => import('./pages/admin/AdminPages'));

export function App() {
  const theme = useTheme();
  const asleep = useAsleep();
  return asleep ? <Asleep /> : <Pages theme={theme} />;
}

function Pages({ theme }: { theme: ReturnType<typeof useTheme> }) {
  return (
    <Routes>
      <Route path="/accept-invite" element={<SetPasswordPage />} />
      <Route path="/reset-password" element={<SetPasswordPage />} />
      <Route path="*" element={<Members theme={theme} />} />
    </Routes>
  );
}

function Members({ theme }: { theme: ReturnType<typeof useTheme> }) {
  const { data: me, error, refetch } = useMe();
  if (error && !me)
    return (
      <Page>
        <LoadFailed message={errorMessage(error)} onRetry={() => void refetch()} />
      </Page>
    );
  if (me === undefined) return <Loading />;
  if (me === null)
    return (
      <Routes>
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        {/* The address stays, so signing in leads to the page that was asked for. */}
        <Route path="*" element={<SignInPage />} />
      </Routes>
    );
  return (
    <Routes>
      <Route element={<Layout me={me} theme={theme} />}>
        <Route index element={<BuilderPage key={me.id} me={me} />} />
        <Route path="/prompts" element={<PromptsPage me={me} />} />
        <Route path="/prompts/:id" element={<BuilderPage key={me.id} me={me} />} />
        <Route path="/characters" element={<CharactersPage />} />
        <Route path="/generator" element={<GeneratorPage key={me.id} me={me} />} />
        <Route path="/account" element={<AccountPage me={me} />} />
        {me.role === 'admin' && (
          <>
            <Route path="/admin" element={<Navigate to="/admin/users" replace />} />
            <Route
              path="/admin/:page"
              element={
                <Suspense fallback={<Loading />}>
                  <AdminPages me={me} missing={<NotFound />} />
                </Suspense>
              }
            />
          </>
        )}
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

const NotFound = () => (
  <Page>
    <title>Page not found · PromptBuilder</title>
    <h1 className="text-[28px] leading-tight font-bold">Page not found</h1>
    <p className="mt-1 mb-4 text-muted">Check the address and try again.</p>
    <ButtonLink to="/">Go to the builder</ButtonLink>
  </Page>
);

/** Only a real page visit wakes the server, so the button loads the whole page again. */
function Asleep() {
  return (
    <main className="mx-auto max-w-lg px-6 py-16">
      <title>Server asleep · PromptBuilder</title>
      <Logo />
      <div role="alert" className="mt-10 rounded-panel bg-panel p-6">
        <h1 className="text-xl font-bold">The server is asleep</h1>
        <p className="mt-1.5 mb-4 text-muted">
          It pauses after 30 minutes without visitors. Waking it takes about 10 seconds. Your draft is saved in this browser.
        </p>
        <Button variant="primary" onClick={() => window.location.reload()}>
          Wake up server
        </Button>
      </div>
    </main>
  );
}
