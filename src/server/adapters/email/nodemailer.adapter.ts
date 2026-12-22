import nodemailer from 'nodemailer';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { recordOutbound } from '@/server/kernel/call-audit';
import type { EmailMessage, EmailPort, EmailSendResult } from '@/server/ports/communications';
import { isRecord } from '@/lib/values';
import { emailRuntimeConfig } from './config';
import { resolveSender, type SenderConfig } from './sender';

export class ConsoleEmailAdapter implements EmailPort {
  readonly name = 'console';

  send(message: EmailMessage): Promise<EmailSendResult> {
    const id = `console_${Date.now()}`;
    console.warn('[ConsoleEmailAdapter] Outbound email', {
      id,
      to: [message.to, ...(message.toMore ?? [])].map((address) => address.replace(/^(.).+(@.+)$/, '$1…$2')),
      copies: (message.cc?.length ?? 0) + (message.bcc?.length ?? 0),
      subject: message.subject,
      provider: this.name,
      delivery: 'not_sent',
    });
    return Promise.resolve({ messageId: id, provider: this.name });
  }
}

/** First value that is set and not blank; env vars are often present but empty. */
function firstNonEmpty(...values: (string | undefined)[]): string | undefined {
  return values.find((value): value is string => value !== undefined && value.trim() !== '');
}

/**
 * The mail server would not take the sender. Said in words, with what to change, because the server's own reply
 * ("553 5.7.1 ...") means nothing to the person who pressed Send.
 */
export class EmailSenderRejectedError extends Error {
  constructor(message: string, options: { cause: unknown }) {
    super(message, options);
    this.name = 'EmailSenderRejectedError';
  }
}

interface SmtpFailure {
  command?: unknown;
  responseCode?: unknown;
  response?: unknown;
}

/** A refusal of the MAIL FROM address, as the server words it; connection and delivery problems are not this. */
function refusedSender(error: unknown): boolean {
  if (!isRecord(error)) return false;
  const failure: SmtpFailure = error;
  if (failure.command === 'MAIL FROM') return true;
  const code = typeof failure.responseCode === 'number' ? failure.responseCode : 0;
  const response = typeof failure.response === 'string' ? failure.response : '';
  return [501, 550, 553, 554].includes(code) && /sender|from address|not owned|spoof|not permitted|not allowed to send|authenticated user/i.test(response);
}

/** Every address a message is delivered to, each once (case ignored). */
export function everyone(message: Pick<EmailMessage, 'to' | 'toMore' | 'cc' | 'bcc'>): string[] {
  const seen = new Set<string>();
  return [message.to, ...(message.toMore ?? []), ...(message.cc ?? []), ...(message.bcc ?? [])].filter((address) => {
    const key = address.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** A single address stays a plain string (what the server has always been given); several are a list. */
const oneOrMany = (addresses: string[]): string | string[] => (addresses.length === 1 ? (addresses[0] ?? '') : addresses);

type Sendable = Pick<nodemailer.Transporter, 'sendMail'>;

export class NodemailerSmtpAdapter implements EmailPort {
  readonly name = 'smtp';
  private readonly transporter: Sendable;
  private readonly sender: SenderConfig;
  /** smtp://host:port when the mail server is ours to name; calls are written to the call audit only then. */
  private readonly endpoint: string | null = null;
  private readonly auditDb: DrizzleDb | undefined;

  /**
   * Everything comes from the deployment's settings (see config.ts); there is no built-in host, address or name. The options are for
   * tests and for a caller that has its own settings.
   */
  constructor(options?: { transporter?: Sendable; sender?: SenderConfig; host?: string; port?: number; user?: string; pass?: string; secure?: boolean; auditEndpoint?: string; auditDb?: DrizzleDb }) {
    this.auditDb = options?.auditDb;
    this.endpoint = options?.auditEndpoint ?? null;
    if (options?.sender !== undefined) {
      this.sender = options.sender;
    } else {
      const config = emailRuntimeConfig(process.env);
      if (config.mailbox === null) throw new Error('SMTP needs EMAIL_FROM set to the mailbox address the mail server lets this instance send as.');
      this.sender = { mailbox: config.mailbox, fromName: config.fromName, policy: config.fromPolicy };
    }
    if (options?.transporter !== undefined) {
      this.transporter = options.transporter;
      return;
    }
    // Accept both SMTP_* and the EMAIL_SMTP_* names documented in .env.example.
    const env = process.env;
    const host = firstNonEmpty(options?.host, env.SMTP_HOST, env.EMAIL_SMTP_HOST);
    if (host === undefined) throw new Error('SMTP needs EMAIL_SMTP_HOST (or SMTP_HOST): there is no built-in mail server.');
    const port = options?.port ?? Number(firstNonEmpty(env.SMTP_PORT, env.EMAIL_SMTP_PORT) ?? 587);
    const user = firstNonEmpty(options?.user, env.SMTP_USER, env.EMAIL_SMTP_USER) ?? '';
    const pass = firstNonEmpty(options?.pass, env.SMTP_PASS, env.EMAIL_SMTP_PASSWORD) ?? '';
    this.endpoint = `smtp://${host}:${String(port)}`;
    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: options?.secure ?? port === 465,
      auth: user !== '' ? { user, pass } : undefined,
    });
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const resolved = resolveSender(this.sender, message);
    let info: unknown;
    const mail = {
        from: resolved.from,
        ...(resolved.sender === null ? {} : { sender: resolved.sender }),
        ...(resolved.replyTo === null ? {} : { replyTo: resolved.replyTo }),
        // Everyone written to, copied or blind-copied is in the envelope; the headers show only To and Cc.
        envelope: { from: resolved.envelopeFrom, to: everyone(message) },
        to: oneOrMany([message.to, ...(message.toMore ?? [])]),
        ...(message.cc === undefined || message.cc.length === 0 ? {} : { cc: [...message.cc] }),
        ...(message.bcc === undefined || message.bcc.length === 0 ? {} : { bcc: [...message.bcc] }),
        subject: message.subject,
        text: message.text,
        html: message.html,
        attachments: message.attachments?.map((a) => ({
          filename: a.filename,
          content: a.content,
          contentType: a.contentType,
        })),
    };
    const sentAt = new Date();
    try {
      info = await this.transporter.sendMail(mail);
      await this.record(mail, sentAt, info, null);
    } catch (error: unknown) {
      await this.record(mail, sentAt, null, error);
      if (!refusedSender(error)) throw error;
      throw new EmailSenderRejectedError(
        this.sender.policy === 'business'
          ? 'The mail server refused the sender address. This instance sends from the business address (EMAIL_FROM_POLICY=business); set EMAIL_FROM_POLICY=mailbox so mail goes out from the mailbox the server allows, then try again.'
          : `The mail server refused the sender address ${this.sender.mailbox}. Set EMAIL_FROM to an address this mail server lets the login send as (usually the login itself), then try again.`,
        { cause: error },
      );
    }

    const messageId = isRecord(info) && typeof info.messageId === 'string' && info.messageId !== ''
      ? info.messageId
      : `smtp_${Date.now()}`;
    return {
      messageId,
      provider: this.name,
    };
  }

  /** The message as it was handed to the mail server, and what the server said, written to the call audit. Attachments are kept as name, type and size only. */
  private async record(mail: { attachments?: { filename?: string; content?: unknown; contentType?: string }[] }, sentAt: Date, info: unknown, error: unknown): Promise<void> {
    if (this.endpoint === null) return;
    const sizeOf = (content: unknown): number => (typeof content === 'string' || content instanceof Uint8Array ? Buffer.byteLength(content) : 0);
    // A link in the message may carry a one-time token (a password reset, an invitation); that is a credential and is replaced.
    const request = JSON.stringify({ ...mail, attachments: mail.attachments?.map((a) => ({ filename: a.filename, contentType: a.contentType, bytes: sizeOf(a.content) })) }).replace(/([?&](?:token|code|key|signature|sig|otp)(?:=|%3D))[^&\s"'\\<>%]*/gi, '$1[REDACTED]');
    const failure = error instanceof Error ? error : null;
    const answer = isRecord(info) ? info : {};
    const line = typeof answer.response === 'string' ? answer.response : null;
    const code = failure !== null && isRecord(failure) && typeof failure.responseCode === 'number' ? failure.responseCode : Number(line?.slice(0, 3));
    await recordOutbound(
      { provider: 'smtp', operation: 'send_email' },
      {
        method: 'SMTP',
        url: this.endpoint,
        headers: {},
        requestText: request,
        status: Number.isFinite(code) ? code : null,
        responseText: info === null ? null : JSON.stringify({ response: line, messageId: answer.messageId, accepted: answer.accepted, rejected: answer.rejected, envelope: answer.envelope }),
        failure: failure === null ? null : failure.message.slice(0, 300),
        errorCode: failure === null ? null : `SMTP_${Number.isFinite(code) ? String(code) : 'FAILED'}`,
        sentAt,
        durationMs: Date.now() - sentAt.getTime(),
      },
      this.auditDb,
    );
  }
}
