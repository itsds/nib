import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { PORT_KEEPALIVE_MS } from '../../shared/constants';
import type { ErrorCode } from '../../shared/errors';
import type { RewriteMode, Usage } from '../../shared/messages';
import type { ConnectRewrite, RewritePort } from '../../shared/rewrite-client';

/** A Port that closed before `done` or `error`: the service worker stopped (TIM-13). */
export type RunErrorCode = ErrorCode | 'CONNECTION_LOST';

export interface RunRequest {
  mode: RewriteMode;
  text: string;
  instruction?: string;
  site: string | null;
  confirmOverBudget?: boolean;
}

export type RunState =
  | { phase: 'idle' }
  | { phase: 'thinking'; request: RunRequest }
  | { phase: 'streaming'; request: RunRequest; raw: string }
  | {
      phase: 'done';
      request: RunRequest;
      raw: string;
      stopReason: string | null;
      usage: Usage;
    }
  | { phase: 'error'; request: RunRequest; code: RunErrorCode; canOverride: boolean }
  | { phase: 'cancelled'; request: RunRequest };

/** One rewrite at a time over a fresh Port. Cancel and unmount abort it (RWR-03). */
export function useRewrite(connect: ConnectRewrite) {
  const [state, setState] = useState<RunState>({ phase: 'idle' });
  const portRef = useRef<RewritePort | null>(null);
  const keepaliveRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);

  const stop = useCallback((sendCancel: boolean) => {
    clearInterval(keepaliveRef.current);
    const port = portRef.current;
    portRef.current = null;
    if (!port) return;
    if (sendCancel) {
      try {
        port.post({ type: 'cancel' });
      } catch {
        // The background is already gone.
      }
    }
    port.disconnect();
  }, []);

  const start = useCallback(
    (request: RunRequest) => {
      stop(true);
      const port = connect();
      portRef.current = port;
      setState({ phase: 'thinking', request });
      let raw = '';
      let finished = false;
      port.onMessage((message) => {
        if (portRef.current !== port) return;
        switch (message.type) {
          case 'thinking':
            setState({ phase: 'thinking', request });
            break;
          case 'delta':
            raw += message.text;
            setState({ phase: 'streaming', request, raw });
            break;
          case 'done':
            finished = true;
            setState({
              phase: 'done',
              request,
              raw: message.fullText,
              stopReason: message.stopReason,
              usage: message.usage,
            });
            stop(false);
            break;
          case 'error':
            finished = true;
            setState({
              phase: 'error',
              request,
              code: message.code,
              canOverride: message.canOverride ?? false,
            });
            stop(false);
            break;
        }
      });
      port.onDisconnect(() => {
        if (portRef.current !== port || finished) return;
        clearInterval(keepaliveRef.current);
        portRef.current = null;
        setState({ phase: 'error', request, code: 'CONNECTION_LOST', canOverride: false });
      });
      port.post({
        type: 'start',
        mode: request.mode,
        text: request.text,
        site: request.site,
        ...(request.instruction ? { instruction: request.instruction } : {}),
        ...(request.confirmOverBudget ? { confirmOverBudget: true } : {}),
      });
      // EXT-01: keep the service worker awake while it streams (thinking can be silent for a while).
      keepaliveRef.current = setInterval(() => {
        try {
          port.post({ type: 'keepalive' });
        } catch {
          // The Port closed; onDisconnect reports it.
        }
      }, PORT_KEEPALIVE_MS);
    },
    [connect, stop],
  );

  const cancel = useCallback(() => {
    stop(true);
    setState((previous) =>
      previous.phase === 'thinking' || previous.phase === 'streaming'
        ? { phase: 'cancelled', request: previous.request }
        : previous,
    );
  }, [stop]);

  // Closing the panel aborts the request (RWR-03, RWR-15).
  useEffect(() => () => stop(true), [stop]);

  return { state, start, cancel };
}
