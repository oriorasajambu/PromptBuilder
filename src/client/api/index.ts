import type { ApiClient, ApiErrorCode, ContentImage } from '../../shared/api';
import { AsleepError, createHttpApi, OfflineError, RefusedError } from './http';

export const isDemo = import.meta.env.VITE_API_MODE === 'demo';
/** The demo code and its data only end up in the demo build. */
export const api: ApiClient =
  import.meta.env.VITE_API_MODE === 'demo' ? await (await import('../demo/browser')).createBrowserDemoApi() : createHttpApi();

const MESSAGES: Partial<Record<ApiErrorCode, string>> = {
  signed_out: 'You were signed out. Sign in to continue.',
  forbidden: "You don't have access to this.",
  not_found: 'This no longer exists. It may have been deleted.',
  wrong_credentials: 'Email or password is incorrect. Try again or reset your password.',
  wrong_password: 'Your current password is incorrect.',
  too_many_attempts: 'Too many tries. Wait 15 minutes and try again.',
  link_expired: 'This link has expired or was already used. Ask an admin for a new one.',
  archived_part: 'One of the parts was archived. Choose another one and save again.',
  email_taken: 'This email address already has an account. Look for it in the list, also among the deactivated ones.',
  last_admin: 'This is the only admin who can sign in. Make someone else an admin first.',
  not_deactivated: 'Deactivate the account before deleting it.',
  changed_elsewhere: 'Someone else changed this part in the meantime. Copy your text, then load the new version.',
  unknown_part: 'One of the chosen parts does not exist any more. Reload the page and choose again.',
  invalid_image: 'This file could not be used as an image. Try another one.',
  limit_reached: 'You reached the limit. Delete something you no longer need first.',
  too_large: 'This is too long to save. Shorten the text and try again.',
  busy: 'The server is busy. Try again in a moment.',
};

export function errorMessage(error: unknown): string {
  if (error instanceof RefusedError && error.code === 'invalid_input' && error.detail) return `Check this field: ${error.detail}.`;
  if (error instanceof RefusedError) return MESSAGES[error.code] ?? 'Something went wrong. Try again.';
  if (error instanceof OfflineError) return "Couldn't reach the server. Check your connection and try again.";
  if (error instanceof AsleepError) return 'The server is asleep.';
  return 'Something went wrong. Try again.';
}
export const isRefused = (error: unknown, code: ApiErrorCode) => error instanceof RefusedError && error.code === code;

export const imageUrl = ({ source, path }: ContentImage) =>
  source === 'static' ? `${import.meta.env.BASE_URL}images/backgrounds/${path}.webp` : `/api/media/${path}.webp`;
