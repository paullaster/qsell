import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { eq } from 'drizzle-orm';
import { drizzleDb, type DrizzleDb } from '@/server/db/drizzle/client';
import { integrationAuditLog } from '@/server/db/drizzle/schema';
import { redactHeaders, redactUrl } from '@/server/domains/payments/engine/redact';
import { has } from '@/lib/values';

/** The longest request or answer kept whole. A longer one is cut and says so at its end. */
export const MAX_KEPT_TEXT = 1_048_576;
const KEEP_FOR_MS = 400 * 24 * 60 * 60 * 1000;

export const keptText = (text: string): string =>
  text.length > MAX_KEPT_TEXT ? `${text.slice(0, MAX_KEPT_TEXT)}\n[cut after ${String(MAX_KEPT_TEXT)} characters]` : text;

/** A header value by name, whatever its letter case. */
export function headerOf(headers: Record<string, string>, name: string): string | null {
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? null : (headers[key] ?? null);
}

export interface InboundCall {
  provider: string;
  operation: string;
  providerId?: string | null;
  companyId?: string | null;
  method: string;
  /** Path and query of the address that was called. A secret in it is replaced. */
  path: string;
  headers: Record<string, string>;
  rawText: string;
  sourceIp: string | null;
}

/**
 * Written down before anything is read from the request: what came, from where, to which address, from which software.
 * Returns the id the answer is added to. A failure to write never stops the request being handled.
 */
export async function recordInbound(call: InboundCall, db: DrizzleDb = drizzleDb): Promise<string | null> {
  try {
    const [row] = await db
      .insert(integrationAuditLog)
      .values({
        correlationId: randomUUID(),
        direction: 'inbound',
        provider: call.provider,
        operation: call.operation,
        providerId: call.providerId ?? null,
        companyId: call.companyId ?? null,
        httpMethod: call.method,
        url: redactUrl(call.path),
        requestHeaders: redactHeaders(call.headers),
        requestBodyText: keptText(call.rawText),
        sourceIp: call.sourceIp,
        userAgent: headerOf(call.headers, 'user-agent'),
        requestSentAt: new Date(),
        callbackReceivedAt: new Date(),
        retentionUntil: new Date(Date.now() + KEEP_FOR_MS),
      })
      .returning({ id: integrationAuditLog.id });
    return row?.id ?? null;
  } catch (error) {
    console.error('[call-audit] could not record an inbound call', error);
    return null;
  }
}

/** What we answered, added once to the record made when the request arrived. */
export async function recordAnswer(id: string | null, answer: { status: number; text: string }, db: DrizzleDb = drizzleDb): Promise<void> {
  if (id === null) return;
  try {
    await db.update(integrationAuditLog).set({ statusCode: answer.status, responseBodyText: keptText(answer.text), responseReceivedAt: new Date() }).where(eq(integrationAuditLog.id, id));
  } catch (error) {
    console.error('[call-audit] could not record an answer', error);
  }
}

export interface OutboundMeta {
  provider: string;
  operation: string;
  providerId?: string | null;
  operationId?: string | null;
  companyId?: string | null;
  correlationId?: string;
}

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
};

/** The address the server's name resolved to when the call was made; empty when it cannot be told. */
async function resolvedAddress(url: string): Promise<string | null> {
  const host = hostOf(url);
  if (!has(host)) return null;
  try {
    return (await lookup(host)).address;
  } catch {
    return null;
  }
}

function errorCodeOf(res: Response | null): string | null {
  if (res === null) return 'NO_RESPONSE';
  return res.status >= 400 ? `HTTP_${String(res.status)}` : null;
}

const sentHeaders = (init: RequestInit | undefined): Record<string, string> => Object.fromEntries(new Headers(init?.headers).entries());

/**
 * A fetch that writes down what it sent and what came back, exactly: the address, the headers (credentials replaced), the body as
 * text, the answer's status, headers and body as text, which server answered and what software it said it was. The caller
 * gets the real answer to read as usual. A failure to write never changes the call or its answer.
 */
export async function auditedFetch(meta: OutboundMeta, url: string, init?: RequestInit, db: DrizzleDb = drizzleDb, fetchImpl: typeof fetch = globalThis.fetch): Promise<Response> {
  const sentAt = new Date();
  const started = Date.now();
  const headers = sentHeaders(init);
  const body = typeof init?.body === 'string' ? init.body : '';
  const remote = resolvedAddress(url);
  let response: Response | null = null;
  let failure: string | null = null;
  try {
    response = await fetchImpl(url, init);
    return response;
  } catch (error) {
    failure = error instanceof Error ? error.message.slice(0, 300) : 'The call failed.';
    throw error;
  } finally {
    const copy = response === null ? null : response.clone();
    void (async () => {
      try {
        const text = copy === null ? null : await copy.text().catch(() => '');
        await db.insert(integrationAuditLog).values({
          correlationId: meta.correlationId ?? randomUUID(),
          direction: 'outbound',
          provider: meta.provider,
          operation: meta.operation,
          providerId: meta.providerId ?? null,
          operationId: meta.operationId ?? null,
          companyId: meta.companyId ?? null,
          httpMethod: init?.method ?? 'GET',
          url: redactUrl(url),
          requestHeaders: redactHeaders(headers),
          requestBodyText: keptText(body),
          responseBodyText: text === null ? null : keptText(text),
          responseHeaders: copy === null ? null : redactHeaders(Object.fromEntries(copy.headers.entries())),
          statusCode: copy?.status ?? null,
          errorCode: errorCodeOf(copy),
          errorMessage: failure,
          durationMs: Date.now() - started,
          requestSentAt: sentAt,
          responseReceivedAt: copy === null ? null : new Date(),
          remoteIp: await remote,
          userAgent: headerOf(headers, 'user-agent'),
          remoteAgent: copy?.headers.get('server') ?? null,
          retentionUntil: new Date(Date.now() + KEEP_FOR_MS),
        });
      } catch (error) {
        console.error('[call-audit] could not record an outbound call', error);
      }
    })();
  }
}
