import { NibError, type ErrorCode } from '../shared/errors';
import type { Logger, RejectReason } from '../shared/log';
import {
  REQUEST_ACCESS,
  type Envelope,
  type Request,
  type RequestOf,
  type RequestType,
  type ResponseOf,
  requestSchema,
} from '../shared/messages';

/** What the router needs to know about who sent a message (a subset of runtime.MessageSender). */
export interface Sender {
  id?: string | undefined;
  url?: string | undefined;
  /** The frame's origin, as Chrome reports it: also set for about:blank and srcdoc frames. */
  origin?: string | undefined;
  tab?: unknown;
  frameId?: number | undefined;
}

export interface HandlerContext {
  sender: Sender;
  fromExtensionPage: boolean;
}

export type Handler<T extends RequestType> = (
  request: RequestOf<T>,
  context: HandlerContext,
) => Promise<ResponseOf<T>>;

export type Handlers = { [T in RequestType]?: Handler<T> };

export interface RouterOptions {
  /** chrome.runtime.id */
  runtimeId: string;
  /** chrome.runtime.getURL('/'), e.g. `chrome-extension://<id>/` */
  extensionOrigin: string;
  handlers: Handlers;
  log: Logger;
}

export type Decision =
  | { kind: 'ignore'; reason: RejectReason }
  | { kind: 'reply'; envelope: Envelope }
  | { kind: 'handle'; request: Request; context: HandlerContext };

export interface Router {
  /** Synchronous checks: sender, schema and access. Never runs a handler. */
  decide(message: unknown, sender: Sender): Decision;
  /** Full handling. Resolves to `undefined` when the message is ignored (no reply is sent). */
  handle(message: unknown, sender: Sender): Promise<Envelope | undefined>;
  /** For `runtime.onMessage.addListener`. */
  listener: (
    message: unknown,
    sender: Sender,
    sendResponse: (response: Envelope) => void,
  ) => boolean;
}

/**
 * A cancelled check is no failure (TIM-09, FLD-13), and a state you can see
 * in the UI (no key, offline, paused by limits) is only a warning. The rest
 * are errors.
 */
const EXPECTED: ReadonlySet<ErrorCode> = new Set([
  'NO_KEY',
  'OFFLINE',
  'RATE_LIMITED',
  'BUDGET_EXCEEDED',
  'FORBIDDEN',
  // Your LanguageTool server isn't running, or Chrome's access to it was
  // taken away (Phase 6c): the Badge says so and Options fixes it.
  'LT_UNREACHABLE',
  'LT_NO_ACCESS',
]);

export function levelOf(code: ErrorCode): 'debug' | 'warn' | 'error' {
  if (code === 'ABORTED') return 'debug';
  return EXPECTED.has(code) ? 'warn' : 'error';
}

export function createRouter(options: RouterOptions): Router {
  const { runtimeId, extensionOrigin, handlers, log } = options;

  function isExtensionPage(sender: Sender): boolean {
    return typeof sender.url === 'string' && sender.url.startsWith(extensionOrigin);
  }

  function decide(message: unknown, sender: Sender): Decision {
    // Only Nib's own contexts. Web pages can't reach runtime.onMessage (no
    // externally_connectable), but other extensions' IDs are refused here too (PRV-06).
    if (!runtimeId || sender.id !== runtimeId) {
      log.warn('message.rejected', { reason: 'sender' });
      return { kind: 'ignore', reason: 'sender' };
    }
    const parsed = requestSchema.safeParse(message);
    if (!parsed.success) {
      log.warn('message.rejected', { reason: 'schema' });
      return { kind: 'reply', envelope: { ok: false, code: 'BAD_REQUEST' } };
    }
    const request = parsed.data;
    const fromExtensionPage = isExtensionPage(sender);
    if (REQUEST_ACCESS[request.type] === 'extension-page' && !fromExtensionPage) {
      log.warn('message.rejected', { reason: 'context', kind: request.type });
      return { kind: 'ignore', reason: 'context' };
    }
    if (!handlers[request.type]) {
      log.warn('message.rejected', { reason: 'unhandled', kind: request.type });
      return { kind: 'reply', envelope: { ok: false, code: 'UNKNOWN' } };
    }
    return { kind: 'handle', request, context: { sender, fromExtensionPage } };
  }

  async function run(request: Request, context: HandlerContext): Promise<Envelope> {
    // The union of handler types can't be narrowed by `request.type` alone.
    const handler = handlers[request.type] as Handler<RequestType>;
    try {
      const data = await handler(request, context);
      return { ok: true, data };
    } catch (error) {
      const code: ErrorCode = error instanceof NibError ? error.code : 'UNKNOWN';
      log[levelOf(code)]('engine.error', { code, kind: request.type });
      return { ok: false, code };
    }
  }

  async function handle(message: unknown, sender: Sender): Promise<Envelope | undefined> {
    const decision = decide(message, sender);
    if (decision.kind === 'ignore') return undefined;
    if (decision.kind === 'reply') return decision.envelope;
    return run(decision.request, decision.context);
  }

  return {
    decide,
    handle,
    listener: (message, sender, sendResponse) => {
      const decision = decide(message, sender);
      if (decision.kind === 'ignore') return false;
      if (decision.kind === 'reply') {
        sendResponse(decision.envelope);
        return false;
      }
      void run(decision.request, decision.context).then(sendResponse);
      // Keep the channel open for the asynchronous reply.
      return true;
    },
  };
}
