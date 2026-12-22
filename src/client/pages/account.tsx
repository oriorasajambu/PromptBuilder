import { useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import type { LinkInfo, Me } from '../../shared/api';
import { PASSWORD_MIN } from '../../shared/constants';
import { api, errorMessage, imageUrl, isDemo, isRefused } from '../api';
import { useAuthOptions, useSwitchUser } from '../api/queries';
import { Button, ButtonLink, ErrorNote, Field, Loading } from '../ui/controls';
import { DemoNotice } from '../demo/DemoNotice';
import { Logo, Page, PageHead } from '../ui/Layout';

const value = (form: HTMLFormElement, name: string) => String(new FormData(form).get(name) ?? '');

function Entrance({ title, text, children }: { title: string; text?: ReactNode; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-[400px] px-6 py-12">
      <title>{`${title} · PromptBuilder`}</title>
      <Logo />
      <h1 className="mt-10 mb-6 text-[32px] leading-[1.15] font-bold">{title}</h1>
      {text && <p className="-mt-4 mb-6 text-muted">{text}</p>}
      {children}
    </main>
  );
}

const SCENES = ['2026-06-07-172713', '2026-06-08-133516', '2026-06-07-163546', '2026-06-08-110614', '2026-06-09-171059', '2026-06-07-180021'];
const sceneUrl = (path: string) => imageUrl({ id: 0, source: 'static', path, width: 640, height: 800, block: null, isPrimary: true });

export function SignInPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <DemoNotice />
      <main className="flex flex-1 flex-wrap">
        <title>Sign in · PromptBuilder</title>
        <section className="flex flex-[1_1_380px] flex-col justify-center px-6 py-12 lg:px-[6vw]">
          <div className="w-full max-w-[380px]">
            <Logo />
            {isDemo ? <DemoEntrance /> : <SignInForm />}
          </div>
        </section>
        <div aria-hidden="true" className="hidden flex-[1.3_1_420px] grid-cols-3 grid-rows-2 gap-1 md:grid">
          {SCENES.map((path) => (
            <div key={path} className="bg-cover bg-center" style={{ backgroundImage: `url(${sceneUrl(path)})` }} />
          ))}
        </div>
      </main>
    </div>
  );
}

function SignInForm() {
  const switchUser = useSwitchUser();
  const signIn = useMutation({ mutationFn: api.signIn, onSuccess: switchUser });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    signIn.mutate({ email: value(event.currentTarget, 'email'), password: value(event.currentTarget, 'password') });
  };
  return (
    <>
      <h1 className="mt-10 mb-6 text-[34px] leading-[1.15] font-bold">Sign in</h1>
      <form onSubmit={submit} className="grid gap-4">
        {signIn.error && <ErrorNote>{errorMessage(signIn.error)}</ErrorNote>}
        <Field label="Email" name="email" type="email" autoComplete="username" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
        <Button type="submit" variant="primary" className="mt-2" disabled={signIn.isPending}>
          {signIn.isPending ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
      <Link to="/forgot-password" className="mt-2 inline-flex min-h-11 items-center text-accent underline">
        Forgot password?
      </Link>
      <p className="mt-4 text-[15px] text-muted">Accounts are created by an admin. Ask them for an invite link.</p>
    </>
  );
}

function DemoEntrance() {
  const switchUser = useSwitchUser();
  const enter = useMutation({
    mutationFn: (who: 'user' | 'admin') => api.signIn({ email: `${who}@example.com`, password: '' }),
    onSuccess: switchUser,
  });
  return (
    <>
      <h1 className="mt-10 mb-2 text-[34px] leading-[1.15] font-bold">Try PromptBuilder</h1>
      <p className="mb-6 text-muted">No account needed. Choose how you want to look around.</p>
      <div className="flex flex-wrap gap-2.5">
        <Button variant="primary" onClick={() => enter.mutate('user')}>
          Enter as user
        </Button>
        <Button onClick={() => enter.mutate('admin')}>Enter as admin</Button>
      </div>
      <p className="mt-6 text-[15px] text-muted">An admin can also manage users, content and images.</p>
    </>
  );
}

export function ForgotPasswordPage() {
  const options = useAuthOptions();
  const request = useMutation({ mutationFn: api.forgotPassword });
  const back = (
    <ButtonLink to="/" className="mt-6">
      Back to sign in
    </ButtonLink>
  );
  if (options.data && !options.data.emailEnabled)
    return (
      <Entrance title="Reset your password">
        <p>Ask an admin for a reset link. It works once and lets you choose a new password.</p>
        {back}
      </Entrance>
    );
  if (request.isSuccess)
    return (
      <Entrance title="Check your email">
        <p role="status">If {request.variables.email} has an account, a reset link is on its way. It works for 1 hour.</p>
        {back}
      </Entrance>
    );
  return (
    <Entrance title="Reset your password" text="We'll email you a link to choose a new password.">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          request.mutate({ email: value(event.currentTarget, 'email') });
        }}
      >
        {request.error && <ErrorNote>{errorMessage(request.error)}</ErrorNote>}
        <Field label="Email" name="email" type="email" autoComplete="username" required />
        <Button type="submit" variant="primary" disabled={request.isPending}>
          Email me a link
        </Button>
      </form>
      {back}
    </Entrance>
  );
}

/** Two matching fields. Returns the password once both are fine. */
function useNewPassword() {
  const [problem, setProblem] = useState<{ password?: string; repeat?: string }>({});
  const check = (form: HTMLFormElement): string | null => {
    const password = value(form, 'password');
    const found =
      password.length < PASSWORD_MIN
        ? { password: `Use at least ${PASSWORD_MIN} characters.` }
        : password !== value(form, 'repeat')
          ? { repeat: 'The passwords are not the same.' }
          : null;
    setProblem(found ?? {});
    return found ? null : password;
  };
  const fields = (
    <>
      <Field
        label="New password"
        name="password"
        type="password"
        autoComplete="new-password"
        hint={`Use at least ${PASSWORD_MIN} characters.`}
        error={problem.password}
        maxLength={200}
        required
      />
      <Field label="Repeat password" name="repeat" type="password" autoComplete="new-password" error={problem.repeat} required />
    </>
  );
  return { check, fields };
}

/** Opened from an invite or reset link. The token is behind the #, so it stays in the browser. */
export function SetPasswordPage() {
  const { hash } = useLocation();
  const token = new URLSearchParams(hash.slice(1)).get('token') ?? '';
  const link = useQuery({ queryKey: ['link', token], queryFn: () => api.inspectLink({ token }), enabled: !!token, staleTime: Infinity });
  if (!token || (link.error && isRefused(link.error, 'link_expired')))
    return (
      <Entrance title="This link no longer works">
        <p>It has expired or was already used. Ask an admin for a new one.</p>
        <ButtonLink to="/" className="mt-6">
          Go to sign in
        </ButtonLink>
      </Entrance>
    );
  if (link.error)
    return (
      <Entrance title="Couldn't open the link">
        <ErrorNote>{errorMessage(link.error)}</ErrorNote>
        <Button className="mt-4" onClick={() => void link.refetch()}>
          Try again
        </Button>
      </Entrance>
    );
  return link.data ? <SetPasswordForm token={token} link={link.data} /> : <Loading />;
}

function SetPasswordForm({ token, link }: { token: string; link: LinkInfo }) {
  const navigate = useNavigate();
  const switchUser = useSwitchUser();
  const { check, fields } = useNewPassword();
  const save = useMutation({
    mutationFn: api.setPassword,
    onSuccess: (me) => {
      switchUser(me);
      void navigate('/', { replace: true });
    },
  });
  const isInvite = link.purpose === 'invite';
  const until = new Date(link.expiresAt).toLocaleString('en', { dateStyle: 'long', timeStyle: 'short' });
  return (
    <Entrance
      title={isInvite ? 'Create your password' : 'Choose a new password'}
      text={`You're ${isInvite ? 'setting up the account' : 'changing the password'} for ${link.email}.`}
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const password = check(event.currentTarget);
          if (password) save.mutate({ token, password });
        }}
      >
        {save.error && <ErrorNote>{errorMessage(save.error)}</ErrorNote>}
        {/* Lets password managers store the right account. */}
        <input type="email" name="email" autoComplete="username" value={link.email} readOnly hidden />
        {fields}
        {isDemo && <p className="text-sm text-muted">The demo does not keep or check passwords. Don't use a real one.</p>}
        <Button type="submit" variant="primary" className="mt-2" disabled={save.isPending}>
          {isInvite ? 'Create password' : 'Save new password'}
        </Button>
      </form>
      <p className="mt-6 text-[15px] text-muted">This link works once and expires on {until}.</p>
    </Entrance>
  );
}

export function AccountPage({ me }: { me: Me }) {
  const switchName = useMutation({ mutationFn: api.updateMe, onSuccess: (updated, _input, _result, { client }) => client.setQueryData(['me'], updated) });
  const { check, fields } = useNewPassword();
  const change = useMutation({ mutationFn: api.changePassword });
  const panel = 'grid content-start gap-4 rounded-panel bg-panel p-6';
  return (
    <Page>
      <PageHead title="Account" text={me.email} />
      <div className="grid max-w-[900px] items-start gap-5 md:grid-cols-2">
        <form
          className={panel}
          onSubmit={(event) => {
            event.preventDefault();
            switchName.mutate({ name: value(event.currentTarget, 'name') });
          }}
        >
          <h2 className="text-xl font-bold">Your name</h2>
          {switchName.error && <ErrorNote>{errorMessage(switchName.error)}</ErrorNote>}
          <Field label="Name" name="name" defaultValue={me.name} autoComplete="name" maxLength={100} required />
          <div className="flex items-center gap-4">
            <Button type="submit" disabled={switchName.isPending}>
              Save name
            </Button>
            <span role="status" className="text-sm text-success">
              {switchName.isSuccess && 'Name saved.'}
            </span>
          </div>
        </form>
        {!isDemo && (
        <form
          className={panel}
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const password = check(form);
            if (password) change.mutate({ current: value(form, 'current'), password }, { onSuccess: () => form.reset() });
          }}
        >
          <h2 className="text-xl font-bold">Password</h2>
          {change.error && <ErrorNote>{errorMessage(change.error)}</ErrorNote>}
          <input type="email" name="email" autoComplete="username" value={me.email} readOnly hidden />
          <Field label="Current password" name="current" type="password" autoComplete="current-password" required />
          {fields}
          <p className="text-sm text-muted">Changing it signs you out on all other devices.</p>
          <div className="flex items-center gap-4">
            <Button type="submit" disabled={change.isPending}>
              Change password
            </Button>
            <span role="status" className="text-sm text-success">
              {change.isSuccess && 'Password changed.'}
            </span>
          </div>
        </form>
        )}
      </div>
    </Page>
  );
}
