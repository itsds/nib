/**
 * A fake `fetch` for the Anthropic SDK: unit tests never reach the network
 * and never spend money (docs/TESTING.md, principle 3).
 */
export interface RecordedCall {
  url: string;
  method: string;
  headers: Headers;
  body: Record<string, unknown> | undefined;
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
