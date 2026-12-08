/**
 * A fake `fetch` for the Anthropic SDK: unit tests never reach the network
 * and never spend money (docs/TESTING.md, principle 3).
 */
export interface RecordedCall {
  url: string;
  method: string;
  headers: Headers;
  body: Record<string, unknown> | undefined;
  signal: AbortSignal | null;
}

export type Responder = (call: RecordedCall) => Response | Promise<Response>;

export function fakeFetch(responder: Responder) {
  const calls: RecordedCall[] = [];
  const fn = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    const call: RecordedCall = {
      url,
      method: (init.method ?? 'GET').toUpperCase(),
      headers: new Headers(init.headers),
      body:
        typeof init.body === 'string'
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined,
      signal: init.signal ?? null,
    };
    calls.push(call);
    if (init.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    return responder(call);
  };
  return Object.assign(fn, { calls });
}

export function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'request-id': 'req_test', ...headers },
  });
}

export function apiError(status: number, type: string, errorCode?: string): Response {
  return json(status, {
    type: 'error',
    error: {
      type,
      message: 'test message',
      ...(errorCode ? { details: { error_code: errorCode } } : {}),
    },
    request_id: 'req_test',
  });
}

export function okMessage(model = 'claude-haiku-5-5'): Response {
  return json(200, {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model,
    content: [{ type: 'text', text: 'OK' }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 14, output_tokens: 2 },
  });
}

export function okModel(id: string): Response {
  return json(200, { type: 'model', id, display_name: id, created_at: '2026-01-01T00:00:00Z' });
}

/** One server-sent event of the Messages streaming API. */
export type SseEvent = { type: string } & Record<string, unknown>;

export interface SseOptions {
  /** Wait this long before each event (fake timers can advance it). */
  delayMs?: number;
  /** Stop sending after this many events and keep the connection open. */
  hangAfter?: number;
  status?: number;
}

/**
 * A `text/event-stream` response that sends `events` one at a time and
 * errors when `signal` aborts, as a real connection would.
 */
export function sse(
  events: SseEvent[],
  signal: AbortSignal | null,
  options: SseOptions = {},
): Response {
  const encoder = new TextEncoder();
  let index = 0;
  const wait = (ms: number) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('aborted', 'AbortError'));
        return;
      }
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new DOMException('aborted', 'AbortError'));
        },
        { once: true },
      );
    });
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (options.hangAfter !== undefined && index >= options.hangAfter) {
          await wait(24 * 60 * 60 * 1000);
        }
        await wait(options.delayMs ?? 0);
      } catch (error) {
        controller.error(error);
        return;
      }
      const event = events[index];
      index += 1;
      if (!event) {
        controller.close();
        return;
      }
      controller.enqueue(
        encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`),
      );
    },
  });
  return new Response(body, {
    status: options.status ?? 200,
    headers: { 'content-type': 'text/event-stream', 'request-id': 'req_test' },
  });
}

export interface StreamedMessage {
  model?: string;
  thinking?: boolean;
  chunks: string[];
  stopReason?: string;
  inTokens?: number;
  outTokens?: number;
  iterations?: Record<string, unknown>[];
  /** Blocks to send before the text, such as a `fallback` block. */
  before?: Record<string, unknown>[];
}

/** The events of one streamed message: optional thinking, then text chunks, then the stop. */
export function messageEvents(message: StreamedMessage): SseEvent[] {
  const model = message.model ?? 'claude-opus-5-5';
  const events: SseEvent[] = [
    {
      type: 'message_start',
      message: {
        id: 'msg_stream',
        type: 'message',
        role: 'assistant',
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: message.inTokens ?? 100, output_tokens: 1 },
      },
    },
  ];
  let index = 0;
  for (const block of message.before ?? []) {
    events.push({ type: 'content_block_start', index, content_block: block });
    events.push({ type: 'content_block_stop', index });
    index += 1;
  }
  if (message.thinking !== false) {
    events.push(
      {
        type: 'content_block_start',
        index,
        content_block: { type: 'thinking', thinking: '', signature: '' },
      },
      { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: 'sig' } },
      { type: 'content_block_stop', index },
    );
    index += 1;
  }
  if (message.chunks.length > 0) {
    events.push({
      type: 'content_block_start',
      index,
      content_block: { type: 'text', text: '' },
    });
    for (const text of message.chunks) {
      events.push({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } });
    }
    events.push({ type: 'content_block_stop', index });
  }
  events.push(
    {
      type: 'message_delta',
      delta: { stop_reason: message.stopReason ?? 'end_turn', stop_sequence: null },
      usage: {
        output_tokens: message.outTokens ?? 50,
        ...(message.iterations ? { iterations: message.iterations } : {}),
      },
    },
    { type: 'message_stop' },
  );
  return events;
}
