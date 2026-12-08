import { browser } from 'wxt/browser';
import {
  REWRITE_PORT,
  type RewriteClientMessage,
  type RewriteServerMessage,
  rewriteServerMessageSchema,
} from './messages';

/**
 * The client end of the `rewrite` Port (docs/PLAN.md section 3.4, step 4),
 * used by the panel in pages and in the popup's Scratchpad. Messages from the
 * background are validated; anything malformed is dropped.
 */
export interface RewritePort {
  post(message: RewriteClientMessage): void;
  onMessage(listener: (message: RewriteServerMessage) => void): void;
  /** Called when the background goes away before the stream finished (TIM-13). */
  onDisconnect(listener: () => void): void;
  disconnect(): void;
}

export type ConnectRewrite = () => RewritePort;

export const connectRewrite: ConnectRewrite = () => {
  const port = browser.runtime.connect({ name: REWRITE_PORT });
  return {
    post: (message) => port.postMessage(message),
    onMessage(listener) {
      port.onMessage.addListener((raw: unknown) => {
        const parsed = rewriteServerMessageSchema.safeParse(raw);
        if (parsed.success) listener(parsed.data);
      });
    },
    onDisconnect: (listener) => port.onDisconnect.addListener(() => listener()),
    disconnect: () => port.disconnect(),
  };
};
