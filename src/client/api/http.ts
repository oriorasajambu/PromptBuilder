import type { ApiClient, ApiErrorCode } from '../../shared/api';
import { APP_HEADER, APP_HEADER_VALUE } from '../../shared/constants';

/** The server understood the request and refused it. */
export class RefusedError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    readonly detail?: string,
  ) {
    super(code);
  }
}
/** The hosting provider answered in place of our server, because it paused it. */
export class AsleepError extends Error {}
/** Nothing answered. */
export class OfflineError extends Error {}

type Fetch = (path: string, init: RequestInit) => Promise<Response>;

async function request<T>(send: Fetch, method: string, path: string, body?: unknown): Promise<T> {
  const isBlob = body instanceof Blob;
  let response: Response;
  try {
    response = await send(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: isBlob || body === undefined ? {} : { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: isBlob ? body : JSON.stringify(body) }),
    });
  } catch {
    throw new OfflineError('No answer from the server');
  }
  if (response.headers.get(APP_HEADER) !== APP_HEADER_VALUE) throw new AsleepError('Not an answer from our server');
  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json();
  if (!response.ok) {
    const { error, message } = data as { error: ApiErrorCode; message?: string };
    throw new RefusedError(error, message);
  }
  return data as T;
}

export function createHttpApi(fetcher: Fetch = (path, init) => fetch(path, init)): ApiClient {
  const get = <T>(path: string) => request<T>(fetcher, 'GET', path);
  const send = <T>(method: string, path: string, body?: unknown) => request<T>(fetcher, method, path, body);
  return {
    authOptions: () => get('/auth/options'),
    me: () => get('/auth/me'),
    signIn: (input) => send('POST', '/auth/sign-in', input),
    signOut: () => send('POST', '/auth/sign-out'),
    forgotPassword: (input) => send('POST', '/auth/forgot-password', input),
    inspectLink: (input) => send('POST', '/auth/link', input),
    setPassword: (input) => send('POST', '/auth/set-password', input),
    changePassword: (input) => send('POST', '/auth/change-password', input),
    updateMe: (input) => send('PATCH', '/auth/me', input),

    content: () => get('/content'),

    characters: () => get('/characters'),
    saveCharacter: (input, id) => (id ? send('PUT', `/characters/${id}`, input) : send('POST', '/characters', input)),
    deleteCharacter: (id) => send('DELETE', `/characters/${id}`),

    prompts: () => get('/prompts'),
    prompt: (id) => get(`/prompts/${id}`),
    savePrompt: (input, id) => (id ? send('PUT', `/prompts/${id}`, input) : send('POST', '/prompts', input)),
    deletePrompt: (id) => send('DELETE', `/prompts/${id}`),

    admin: {
      users: () => get('/admin/users'),
      createUser: (input) => send('POST', '/admin/users', input),
      createLink: (id) => send('POST', `/admin/users/${id}/link`),
      updateUser: (id, input) => send('PUT', `/admin/users/${id}`, input),
      deactivateUser: (id) => send('POST', `/admin/users/${id}/deactivate`),
      restoreUser: (id) => send('POST', `/admin/users/${id}/restore`),
      deleteUser: (id, input) => send('DELETE', `/admin/users/${id}`, input),

      content: () => get('/admin/content'),
      createBlock: (input) => send('POST', '/admin/content', input),
      updateBlock: (input) => send('PUT', '/admin/content', input),
      archiveBlock: (input) => send('POST', '/admin/content/archive', input),

      images: () => get('/admin/images'),
      assignImage: (id, input) => send('PUT', `/admin/images/${id}`, input),
      uploadImage: (file) => send('POST', '/admin/images', file),
      deleteImage: (id) => send('DELETE', `/admin/images/${id}`),
    },
  };
}
