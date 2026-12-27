import type { MailMessage } from '../../mail/mailer.ts';

// Names are left out on purpose: registration is public, so anyone could use
// that field to send their own text to a stranger under Veyora's address.
// Tokens go after "#", which browsers never send to servers or in Referer.

export function confirmRegistrationEmail(to: string, origin: string, token: string): MailMessage {
  return {
    to,
    subject: 'Confirm your Veyora account',
    text: `Finish creating your Veyora account by opening this link and entering the password you chose:

${origin}/verify-email.html#token=${token}

The link works for 24 hours. If you did not try to register, ignore this email and no account will be created.`,
  };
}

export function alreadyRegisteredEmail(to: string, origin: string): MailMessage {
  return {
    to,
    subject: 'You already have a Veyora account',
    text: `Someone tried to register at Veyora with this email address, which already has an account. Nothing has changed.

If it was you, sign in here: ${origin}/login.html
If you forgot your password, choose "Forgot password?" on that page.

If it was not you, you can ignore this email.`,
  };
}

export function passwordResetEmail(to: string, origin: string, token: string): MailMessage {
  return {
    to,
    subject: 'Reset your Veyora password',
    text: `Open this link to choose a new Veyora password:

${origin}/reset-password.html#token=${token}

The link works once, for 30 minutes. If you did not ask for this, ignore this email and your password will stay the same.`,
  };
}
