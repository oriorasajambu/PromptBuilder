/** Accounts that exist only in the test databases. */
export const PASSWORD = 'correct horse battery';
export const ACCOUNTS = {
  admin: { email: 'admin@example.com', name: 'Rio', role: 'admin' },
  mira: { email: 'mira@example.com', name: 'Mira', role: 'user' },
  phone: { email: 'phone@example.com', name: 'Pat', role: 'user' },
} as const;
