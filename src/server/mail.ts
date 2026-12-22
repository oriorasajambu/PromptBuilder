import { createTransport } from 'nodemailer';
import type { Config } from './config';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}
export interface Mailer {
  enabled: boolean;
  /** Returns whether the mail was handed over. Never throws: links can always be copied instead. */
  send(mail: Mail): Promise<boolean>;
}

export function createMailer(config: Config): Mailer {
  if (!config.SMTP_HOST) return { enabled: false, send: async () => false };
  const transport = createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_PORT === 465,
    requireTLS: config.SMTP_PORT === 587,
    ...(config.SMTP_USER ? { auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD ?? '' } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return {
    enabled: true,
    async send(mail) {
      try {
        await transport.sendMail({ from: config.SMTP_FROM, ...mail });
        return true;
      } catch (error) {
        // The message can hold a sign-in link, so only the reason is logged.
        console.error('Email could not be sent:', error instanceof Error ? error.message : 'unknown reason');
        return false;
      }
    },
  };
}

export function linkMail(to: string, purpose: 'invite' | 'reset', url: string): Mail {
  return purpose === 'invite'
    ? {
        to,
        subject: 'Your PromptBuilder account',
        text: `You have been invited to PromptBuilder.\n\nCreate your password here:\n${url}\n\nThe link works once and expires in 7 days.`,
      }
    : {
        to,
        subject: 'Reset your PromptBuilder password',
        text: `Choose a new password here:\n${url}\n\nThe link works once and expires in 1 hour. If you did not ask for this, ignore this email.`,
      };
}
