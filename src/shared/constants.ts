/** Shared with the website, so this file must not import the validation library. */
export const PASSWORD_MIN = 12;
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const IMAGE_MAX_SIDE = 1600;

/** Sent on every API response. A response without it did not come from our server. */
export const APP_HEADER = 'X-App';
export const APP_HEADER_VALUE = 'promptbuilder';

export interface Health {
  status: 'ok' | 'degraded';
  database: 'up' | 'down';
}
