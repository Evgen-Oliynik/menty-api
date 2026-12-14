import { Inject, Injectable } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import type { Email, EmailSender } from './email-sender.js';

/** Injection token of `SmtpOptions`. */
export const SMTP_OPTIONS = Symbol('SMTP_OPTIONS');

export interface SmtpOptions {
  /** Without a host and a sender address, nothing is sent. */
  host: string | undefined;
  port: number;
  /** TLS from the start (port 465); otherwise STARTTLS when offered. */
  secure: boolean;
  user: string | undefined;
  pass: string | undefined;
  from: string | undefined;
}

@Injectable()
export class SmtpEmailSender implements EmailSender {
  readonly configured: boolean;
  private readonly transport;

  constructor(@Inject(SMTP_OPTIONS) private readonly options: SmtpOptions) {
    const { host, port, secure, user, pass, from } = options;
    this.configured = Boolean(host && from);
    this.transport = createTransport({
      host,
      port,
      secure,
      auth: user ? { user, pass } : undefined,
      // Nodemailer waits minutes by default, and a request waits on this.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 10_000,
    });
  }

  async send(email: Email): Promise<void> {
    await this.transport.sendMail({ from: this.options.from, ...email });
  }
}
