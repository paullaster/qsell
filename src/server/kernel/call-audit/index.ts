import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { eq } from 'drizzle-orm';
import { drizzleDb, type DrizzleDb } from '@/server/db/drizzle/client';
import { integrationAuditLog } from '@/server/db/drizzle/schema';
import { redactHeaders, redactUrl, sealSecrets } from '@/server/domains/payments/engine/redact';
import { has } from '@/lib/values';

/** The longest request or answer kept whole. A longer one is cut and says so at its end. */
export const MAX_KEPT_TEXT = 1_048_576;
const KEEP_FOR_MS = 400 * 24 * 60 * 60 * 1000;

export const keptText = (text: string): string => {
  const sealed = sealSecrets(text);
  return sealed.length > MAX_KEPT_TEXT ? `${sealed.slice(0, MAX_KEPT_TEXT)}\n[cut after ${String(MAX_KEPT_TEXT)} characters]` : sealed;
};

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
async function resolvedAddress(host: string | null): Promise<string | null> {
  if (!has(host)) return null;
  try {
    return (await lookup(host)).address;
  } catch {
    return null;
  }
}

function errorCodeOf(status: number | null): string | null {
  if (status === null) return 'NO_RESPONSE';
  return status >= 400 ? `HTTP_${String(status)}` : null;
}

export interface OutboundRecord {
  method: string;
  /** The address called: https://..., or smtp://host:port for mail. */
  url: string;
  headers: Record<string, string>;
  requestText: string;
  status: number | null;
  responseHeaders?: Record<string, string> | null;
  responseText: string | null;
  failure: string | null;
  errorCode?: string | null;
  sentAt: Date;
  durationMs: number;
  remoteAgent?: string | null;
}

/** Writes one call that left, whatever it was: the exact request and what came back. A failure to write never changes the call. */
export async function recordOutbound(meta: OutboundMeta, call: OutboundRecord, db: DrizzleDb = drizzleDb): Promise<void> {
  try {
    await db.insert(integrationAuditLog).values({
      correlationId: meta.correlationId ?? randomUUID(),
      direction: 'outbound',
      provider: meta.provider,
      operation: meta.operation,
      providerId: meta.providerId ?? null,
      operationId: meta.operationId ?? null,
      companyId: meta.companyId ?? null,
      httpMethod: call.method,
      url: redactUrl(call.url),
      requestHeaders: redactHeaders(call.headers),
      requestBodyText: keptText(call.requestText),
      responseBodyText: call.responseText === null ? null : keptText(call.responseText),
      responseHeaders: call.responseHeaders === undefined || call.responseHeaders === null ? null : redactHeaders(call.responseHeaders),
      statusCode: call.status,
      errorCode: call.errorCode === undefined ? errorCodeOf(call.status) : call.errorCode,
      errorMessage: call.failure,
      durationMs: call.durationMs,
      requestSentAt: call.sentAt,
      responseReceivedAt: call.status === null ? null : new Date(),
      remoteIp: await resolvedAddress(hostOf(call.url)),
      userAgent: headerOf(call.headers, 'user-agent'),
      remoteAgent: call.remoteAgent ?? null,
      retentionUntil: new Date(Date.now() + KEEP_FOR_MS),
    });
  } catch (error) {
    console.error('[call-audit] could not record an outbound call', error);
  }
}

const sentHeaders = (init: RequestInit | undefined): Record<string, string> => Object.fromEntries(new Headers(init?.headers).entries());

/**
 * A fetch that writes down what it sent and what came back, exactly: the address, the headers (credentials replaced), the body as
 * text, the answer's status, headers and body as text, which server answered and what software it said it was. The caller
 * gets the real answer to read as usual.
 */
export async function auditedFetch(meta: OutboundMeta, url: string, init?: RequestInit, db: DrizzleDb = drizzleDb, fetchImpl: typeof fetch = globalThis.fetch): Promise<Response> {
  const sentAt = new Date();
  const started = Date.now();
  const headers = sentHeaders(init);
  const requestText = typeof init?.body === 'string' ? init.body : '';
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
      const text = copy === null ? null : await copy.text().catch(() => '');
      await recordOutbound(
        meta,
        {
          method: init?.method ?? 'GET',
          url,
          headers,
          requestText,
          status: copy?.status ?? null,
          responseHeaders: copy === null ? null : Object.fromEntries(copy.headers.entries()),
          responseText: text,
          failure,
          sentAt,
          durationMs: Date.now() - started,
          remoteAgent: copy?.headers.get('server') ?? null,
        },
        db,
      );
    })();
  }
}

/** The path of an address with any secret in it replaced, as the name of what was asked for. */
const pathOf = (url: string): string => {
  try {
    return redactUrl(new URL(url).pathname);
  } catch {
    return url;
  }
};

function addressOf(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

/**
 * A drop-in `fetch` for a client of one outside service: every call it makes is kept by `auditedFetch`, named by the service and
 * "METHOD /path". Use it as the default `fetch` of an adapter, so tests that pass their own fetch stay off the database.
 */
export function auditedFetcher(provider: string, meta: Omit<OutboundMeta, 'provider' | 'operation'> = {}): typeof fetch {
  return ((input: string | URL | Request, init?: RequestInit) => {
    const url = addressOf(input);
    return auditedFetch({ ...meta, provider, operation: `${init?.method ?? 'GET'} ${pathOf(url)}` }, url, init);
  });
}

/** A call that arrived from another system: read first, written down, and the answer added when it is sent. */
export async function captureInbound(req: Request, provider: string, operation: string, providerId: string | null = null, maxBytes = 10_485_760) {
  // A body that declares itself larger than any real call is not read; the record says so.
  const declared = Number(req.headers.get('content-length'));
  const tooLarge = Number.isFinite(declared) && declared > maxBytes;
  let rawText = '';
  if (tooLarge) rawText = `[a body of ${String(declared)} bytes was declared and not read]`;
  else if (req.method !== 'GET') rawText = await req.text();
  const headers = Object.fromEntries(req.headers.entries());
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const sourceIp = has(forwarded) ? forwarded : (req.headers.get('x-real-ip') ?? null);
  const url = new URL(req.url);
  const auditId = await recordInbound({ provider, operation, providerId, method: req.method, path: `${url.pathname}${url.search}`, headers, rawText, sourceIp });
  return { rawText, headers, sourceIp, auditId, url };
}

/** Adds the answer to the record of the call it answers and hands the same response back. */
export async function finishInbound(auditId: string | null, response: Response): Promise<Response> {
  if (auditId === null) return response;
  await recordAnswer(auditId, { status: response.status, text: await response.clone().text().catch(() => '') });
  return response;
}
