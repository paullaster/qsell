import type { EmailMessage, EmailPort, EmailSendResult } from '@/server/ports/communications';

/** Names that RFC 2606 and RFC 6761 keep out of the real internet; mail to them can only bounce. */
const RESERVED_SUFFIXES = ['.test', '.example', '.invalid', '.localhost', '.local'];
const RESERVED_DOMAINS = ['example.com', 'example.net', 'example.org'];

export function isReservedAddress(address: string): boolean {
  const domain = address.trim().toLowerCase().split('@').pop() ?? '';
  return RESERVED_DOMAINS.includes(domain) || RESERVED_SUFFIXES.some((suffix) => domain.endsWith(suffix));
}

/**
 * Wraps the real mail port so a test or a seeded record never sends to an address that cannot exist. Such addresses are dropped; when
 * none is left the mail is not sent at all. Without this every run of the tests filled the mail server's inbox with bounces.
 */
export class ReservedDomainGuard implements EmailPort {
  readonly name: string;

  constructor(private readonly inner: EmailPort) {
    this.name = inner.name;
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const keep = (list: readonly string[] | undefined): string[] => (list ?? []).filter((address) => !isReservedAddress(address));
    const to = [message.to, ...(message.toMore ?? [])].filter((address) => !isReservedAddress(address));
    const [first, ...more] = to;
    if (first === undefined) {
      console.warn('[ReservedDomainGuard] Mail not sent: every recipient is on a reserved test domain', { subject: message.subject });
      return { messageId: `skipped_${Date.now()}`, provider: this.name };
    }
    return await this.inner.send({ ...message, to: first, toMore: more, cc: keep(message.cc), bcc: keep(message.bcc) });
  }
}
