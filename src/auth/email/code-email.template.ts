import { EMAIL_CODE_TTL_MINUTES } from './email-code.js';
import type { Email } from './email-sender.js';

/** The text of the sign-in code email. */
export const codeEmail = (to: string, code: string): Email => {
  const lines = `It works for ${EMAIL_CODE_TTL_MINUTES} minutes. If you didn't ask for it, ignore this email.`;
  return {
    to,
    subject: `Your Menty code: ${code}`,
    text: `Your code is ${code}. ${lines}`,
    html: `<p>Your code is <strong>${code}</strong>. ${lines}</p>`,
  };
};
