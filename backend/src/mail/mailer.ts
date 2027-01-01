import { createTransport } from 'nodemailer';
import type { Env } from '../config/env.ts';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Where an answer goes, if not to the sender. */
  replyTo?: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export function createSmtpMailer(env: Pick<Env, 'SMTP_URL' | 'MAIL_FROM' | 'NODE_ENV'>): Mailer {
  const transport = createTransport({
    url: env.SMTP_URL,
    // Messages carry sign-in links, so production must never fall back to plaintext.
    requireTLS: env.NODE_ENV === 'production',
    connectionTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    async send({ replyTo, ...message }) {
      // As an object, so that a comma in a visitor's address cannot add a second one.
      await transport.sendMail({ from: env.MAIL_FROM, ...message, ...(replyTo ? { replyTo: { name: '', address: replyTo } } : {}) });
    },
  };
}
