import { z } from 'zod';

const flagless = (value: unknown) => (value === '' ? undefined : value);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(flagless, schema.optional());

const schema = z
  .object({
    DATABASE_URL: z.string().regex(/^(mysql|mariadb):\/\//, 'must start with mysql:// or mariadb://'),
    PORT: z.coerce.number().int().min(1).max(65535).default(8080),
    /** Address people open. Used for links and to refuse requests from other sites. */
    APP_URL: z.url({ protocol: /^https?$/ }).transform((url) => new URL(url).origin),
    UPLOAD_DIR: z.string().min(1).default('./uploads'),
    BOOTSTRAP_ADMIN_EMAIL: optional(z.string().trim().toLowerCase().pipe(z.email())),
    /** Header in which the hosting provider puts the visitor's address, for example `cf-connecting-ip`. */
    CLIENT_IP_HEADER: optional(z.string().trim().toLowerCase()),
    SMTP_HOST: optional(z.string()),
    SMTP_PORT: z.coerce.number().int().default(587),
    SMTP_USER: optional(z.string()),
    SMTP_PASSWORD: optional(z.string()),
    SMTP_FROM: optional(z.string()),
  })
  .refine((c) => !c.SMTP_HOST || c.SMTP_FROM, { path: ['SMTP_FROM'], message: 'is needed when SMTP_HOST is set' });
export type Config = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    // Name the setting and the problem, never the value: it can hold a password.
    const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration. ${problems.join('; ')}`);
  }
  return result.data;
}
