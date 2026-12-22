import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import type { AccountLink, AdminUser, Me, Role } from '../../../shared/api';
import { api, errorMessage } from '../../api';
import { useAdminUsers } from '../../api/queries';
import { copyText } from '../../copy';
import { Button, ConfirmDialog, ErrorNote, Field, inputClass, LoadFailed, Loading, Modal, Select, Tag } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { PageHead } from '../../ui/Layout';

const STATUS = { active: 'Active', invited: 'Invited', deactivated: 'Deactivated' } as const;
type Asking = { what: 'add' } | { what: 'edit' | 'deactivate' | 'delete'; user: AdminUser };
interface NewLink {
  link: AccountLink;
  user: AdminUser;
}

export function UsersPage({ me }: { me: Me }) {
  const users = useAdminUsers();
  const client = useQueryClient();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [newLink, setNewLink] = useState<NewLink | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: ['admin', 'users'] });
  const createLink = useMutation({
    mutationFn: async (user: AdminUser) => ({ user, link: await api.admin.createLink(user.id) }),
    onSuccess: setNewLink,
  });
  const restore = useMutation({ mutationFn: (user: AdminUser) => api.admin.restoreUser(user.id), onSuccess: refresh });
  const failed = createLink.error ?? restore.error;
  const close = () => setAsking(null);
  const done = async () => {
    await refresh();
    close();
  };

  return (
    <>
      <PageHead title="Users" text="Only people you add here can sign in.">
        <Button variant="primary" onClick={() => setAsking({ what: 'add' })}>
          <Icon name="plus" />
          Add user
        </Button>
      </PageHead>
      {newLink && <LinkReady key={newLink.link.url} {...newLink} onClose={() => setNewLink(null)} />}
      {failed && (
        <div className="mb-5">
          <ErrorNote>{errorMessage(failed)}</ErrorNote>
        </div>
      )}
      {!users.data ? (
        users.error ? (
          <LoadFailed message={errorMessage(users.error)} onRetry={() => void users.refetch()} />
        ) : (
          <Loading />
        )
      ) : (
        <div className="overflow-x-auto rounded-panel bg-panel">
          <table className="w-full min-w-[940px] text-left text-[15px] [&_td]:px-4 [&_td]:py-3 [&_th]:px-4 [&_th]:py-3">
            <thead className="border-b border-divider text-sm text-muted">
              <tr>
                {['Name', 'Email', 'Role', 'Status', 'Last sign-in', 'Actions'].map((name) => (
                  <th key={name} scope="col" className="font-medium">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-divider">
              {users.data.map((user) => (
                <tr key={user.id}>
                  <th scope="row" className="font-bold wrap-anywhere">
                    {user.name}
                  </th>
                  <td className="wrap-anywhere">{user.email}</td>
                  <td>{user.role === 'admin' ? 'Admin' : 'User'}</td>
                  <td>
                    <Tag accent={user.status !== 'active'}>{STATUS[user.status]}</Tag>
                  </td>
                  <td>{user.lastSignInAt ? new Date(user.lastSignInAt).toLocaleDateString('en', { dateStyle: 'medium' }) : 'Never'}</td>
                  <td>
                    <div role="group" aria-label={`Actions for ${user.name}`} className="flex flex-wrap gap-2">
                      {user.status === 'deactivated' ? (
                        <>
                          <Button onClick={() => restore.mutate(user)} disabled={restore.isPending}>
                            Restore
                          </Button>
                          <Button variant="plain" onClick={() => setAsking({ what: 'delete', user })}>
                            Delete
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button onClick={() => createLink.mutate(user)} disabled={createLink.isPending}>
                            {user.status === 'invited' ? 'New invite link' : 'Reset link'}
                          </Button>
                          <Button onClick={() => setAsking({ what: 'edit', user })}>Edit</Button>
                          {user.id !== me.id && (
                            <Button variant="plain" onClick={() => setAsking({ what: 'deactivate', user })}>
                              Deactivate
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {asking?.what === 'add' && (
        <UserForm
          onClose={close}
          onDone={async (created) => {
            if (created) setNewLink(created);
            await done();
          }}
        />
      )}
      {asking?.what === 'edit' && (
        <UserForm
          user={asking.user}
          onClose={close}
          onDone={async () => {
            if (asking.user.id === me.id) await client.invalidateQueries({ queryKey: ['me'] });
            await done();
          }}
        />
      )}
      {asking?.what === 'deactivate' && <Deactivate user={asking.user} onClose={close} onDone={done} />}
      {asking?.what === 'delete' && <Delete user={asking.user} onClose={close} onDone={done} />}
    </>
  );
}

function LinkReady({ link, user, onClose }: NewLink & { onClose: () => void }) {
  const copy = useMutation({ mutationFn: () => copyText(link.url) });
  const lifetime = link.purpose === 'invite' ? '7 days' : '1 hour';
  return (
    <section aria-label="New link" className="mb-5 grid gap-3 rounded-panel bg-accent-tint p-4">
      <div role="status">
        <strong>
          {link.purpose === 'invite' ? 'Invite' : 'Reset'} link ready for {user.name}
        </strong>
        <p className="text-[15px]">
          {link.emailed ? `It was emailed to ${user.email}. You can also send it yourself.` : 'Send it yourself.'} It works once and expires in {lifetime}. You
          won't see it again.
        </p>
      </div>
      <div className="flex flex-wrap gap-2.5">
        <input
          aria-label="Link"
          readOnly
          value={link.url}
          onFocus={(event) => event.target.select()}
          className={`${inputClass} flex-[1_1_260px] font-mono text-sm`}
        />
        <Button onClick={() => copy.mutate()}>
          <Icon name="copy" />
          Copy link
        </Button>
        <Button variant="plain" onClick={onClose}>
          Done
        </Button>
      </div>
      <p role="status" className="text-sm empty:hidden">
        {copy.data === true && 'Link copied.'}
        {copy.data === false && "Couldn't copy. Select the link and copy it yourself."}
      </p>
    </section>
  );
}

function UserForm({ user, onClose, onDone }: { user?: AdminUser; onClose: () => void; onDone: (created?: NewLink) => Promise<void> }) {
  const save = useMutation({
    mutationFn: async (input: { email: string; name: string; role: Role }) => {
      if (!user) return api.admin.createUser(input);
      await api.admin.updateUser(user.id, input);
    },
    onSuccess: (created) => onDone(created),
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '');
    save.mutate({ email: text('email'), name: text('name'), role: text('role') as Role });
  };
  return (
    <Modal title={user ? `Edit ${user.name}` : 'Add user'} onClose={onClose}>
      <form onSubmit={submit} className="mt-4 grid gap-4">
        {save.error && <ErrorNote>{errorMessage(save.error)}</ErrorNote>}
        <Field label="Name" name="name" defaultValue={user?.name} maxLength={100} required autoComplete="off" />
        {user ? (
          <p className="text-[15px] text-muted">{user.email}</p>
        ) : (
          <Field label="Email" name="email" type="email" maxLength={254} required autoComplete="off" />
        )}
        <Select label="Role" name="role" defaultValue={user?.role ?? 'user'}>
          <option value="user">User</option>
          <option value="admin">Admin: can manage users, content and images</option>
        </Select>
        <div className="flex flex-wrap gap-2.5">
          <Button type="submit" variant="primary" disabled={save.isPending}>
            {user ? 'Save user' : 'Add user'}
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}

interface StepProps {
  user: AdminUser;
  onClose: () => void;
  onDone: () => Promise<void>;
}
function Deactivate({ user, onClose, onDone }: StepProps) {
  const run = useMutation({ mutationFn: () => api.admin.deactivateUser(user.id), onSuccess: onDone });
  return (
    <ConfirmDialog
      title={`Deactivate ${user.name}?`}
      confirm="Deactivate user"
      cancel="Keep user"
      busy={run.isPending}
      error={run.error ? errorMessage(run.error) : undefined}
      onConfirm={() => run.mutate()}
      onClose={onClose}
    >
      They will be signed out now. Their prompts are kept, and you can restore the account later.
    </ConfirmDialog>
  );
}
function Delete({ user, onClose, onDone }: StepProps) {
  const [email, setEmail] = useState('');
  const run = useMutation({ mutationFn: () => api.admin.deleteUser(user.id, { email }), onSuccess: onDone });
  return (
    <ConfirmDialog
      title={`Delete ${user.name} for good?`}
      confirm="Delete for good"
      cancel="Keep user"
      busy={run.isPending}
      blocked={email.trim().toLowerCase() !== user.email}
      error={run.error ? errorMessage(run.error) : undefined}
      onConfirm={() => run.mutate()}
      onClose={onClose}
    >
      <p className="mb-4">The account and all its prompts and characters are deleted. This can't be undone.</p>
      <Field label={`Type ${user.email} to confirm`} value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="off" />
    </ConfirmDialog>
  );
}
