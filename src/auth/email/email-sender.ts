/** Injection token of the `EmailSender`. */
export const EMAIL_SENDER = Symbol('EMAIL_SENDER');

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSender {
  /** False when no mail server is set up, so nothing can be sent. */
  readonly configured: boolean;
  send(email: Email): Promise<void>;
}
