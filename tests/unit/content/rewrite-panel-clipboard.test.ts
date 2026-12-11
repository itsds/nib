// @vitest-environment happy-dom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type PanelActions,
  type PanelSource,
  RewritePanel,
} from '../../../src/content/ui/RewritePanel';
import type { RewriteClientMessage, RewriteServerMessage } from '../../../src/shared/messages';
import type { ConnectRewrite } from '../../../src/shared/rewrite-client';

/**
 * The Rewrite Panel's clipboard workflow (Phase 6d, task 6d.4) with a fake
 * rewrite Port. The real browser, paste and copy are covered by
 * tests/e2e/clipboard.spec.ts; this covers what Playwright can't make a
 * browser do, such as refusing to copy (CLP-07).
 */

const PASTED = 'i has a apple. Teh meeting is tomorow.';
const REWRITE = 'I have an apple. The meeting is tomorrow.';

function fakeConnect(reply: { text: string; stopReason?: string | null }) {
  const sent: RewriteClientMessage[] = [];
  const connect: ConnectRewrite = () => {
    let listener: ((message: RewriteServerMessage) => void) | null = null;
    return {
      post(message) {
        sent.push(message);
        if (message.type !== 'start') return;
        queueMicrotask(() => {
          listener?.({ type: 'delta', text: reply.text });
          listener?.({
            type: 'done',
            fullText: reply.text,
            usage: { inTokens: 1, outTokens: 1, model: 'mock' },
            stopReason: reply.stopReason === undefined ? 'end_turn' : reply.stopReason,
          });
        });
      },
      onMessage(next) {
        listener = next;
      },
      onDisconnect: () => undefined,
      disconnect: () => undefined,
    };
  };
  return { connect, sent };
}

const CLIPBOARD: PanelSource = {
  kind: 'clipboard',
  text: '',
  rich: false,
  tooLong: false,
  site: null,
};

let root: HTMLDivElement;

beforeEach(() => {
  root = document.createElement('div');
  document.body.append(root);
});

afterEach(() => {
  render(null, root);
  root.remove();
  vi.restoreAllMocks();
});

function actions(overrides: Partial<PanelActions> = {}): PanelActions {
  return {
    copy: vi.fn(() => Promise.resolve(true)),
    afterCopy: vi.fn(),
    openOptions: vi.fn(),
    close: vi.fn(),
    ...overrides,
  };
}

async function mount(
  panelActions: PanelActions,
  connect: ConnectRewrite,
  source: PanelSource = CLIPBOARD,
  variant: 'page' | 'popup' = 'page',
) {
  await act(() => {
    render(h(RewritePanel, { source, actions: panelActions, connect, variant }), root);
  });
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** A click as a person makes it: Nib's buttons ignore clicks from page scripts. */
async function press(el: Element | null) {
  if (!el) throw new Error('nothing to press');
  const event = new MouseEvent('click', { bubbles: true });
  Object.defineProperty(event, 'isTrusted', { value: true });
  await act(() => {
    el.dispatchEvent(event);
  });
  await settle();
}

function box(): HTMLTextAreaElement {
  const area = root.querySelector('textarea');
  if (!area) throw new Error('no paste box');
  return area;
}

/** Ctrl+V into the box: a paste event, then the browser puts the text in. */
async function paste(text: string) {
  const area = box();
  await act(() => {
    area.dispatchEvent(new Event('paste', { bubbles: true, composed: true }));
    if (text) {
      area.value += text;
      area.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    }
  });
  await settle();
}

const byTestId = (id: string) => root.querySelector(`[data-testid="${id}"]`);
const button = (name: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) ?? null;

async function rewritten(
  panelActions: PanelActions,
  reply: { text: string; stopReason?: string | null },
) {
  const { connect, sent } = fakeConnect(reply);
  await mount(panelActions, connect);
  await paste(PASTED);
  await press(button('Polish'));
  expect(root.querySelector('[data-testid="nib-panel"]')?.getAttribute('data-phase')).toBe('done');
  return sent;
}

describe('the clipboard panel (Phase 6d)', () => {
  it('CLP-01, CLP-03: the box has focus and the steps lead; nothing is sent until a mode', async () => {
    const { connect, sent } = fakeConnect({ text: REWRITE });
    await mount(actions(), connect);
    expect(document.activeElement).toBe(box());
    expect(box().placeholder).toBe('Press Ctrl+V to paste your text');
    expect(byTestId('nib-step')?.textContent).toBe(
      'Copy your text in your document (Ctrl+C), then press Ctrl+V here.',
    );
    expect(button('Polish')?.disabled).toBe(true);

    await paste(PASTED);
    expect(byTestId('nib-step')?.textContent).toBe('Choose how to rewrite it.');
    expect(button('Polish')?.disabled).toBe(false);
    expect(sent).toEqual([]);

    await press(button('Polish'));
    expect(sent.filter((m) => m.type === 'start')).toEqual([
      { type: 'start', mode: 'polish', text: PASTED, site: null },
    ]);
    expect(byTestId('nib-step')?.textContent).toBe('Press Copy, then Ctrl+V in your document.');
  });

  it('CLP-06: a copy that works hands over to the panel’s owner, which closes it', async () => {
    const panelActions = actions();
    await rewritten(panelActions, { text: REWRITE });
    await press(button('Copy'));
    expect(panelActions.copy).toHaveBeenCalledWith(REWRITE);
    expect(panelActions.afterCopy).toHaveBeenCalledOnce();
    // The owner says it in the page's note; the panel is gone by then.
    expect(byTestId('nib-status')?.textContent).not.toBe('Copied.');
  });

  it('CLP-07: when the browser refuses to copy, the panel stays and says what to do', async () => {
    const panelActions = actions({ copy: vi.fn(() => Promise.resolve(false)) });
    await rewritten(panelActions, { text: REWRITE });
    await press(button('Copy'));
    expect(panelActions.afterCopy).not.toHaveBeenCalled();
    expect(panelActions.close).not.toHaveBeenCalled();
    expect(byTestId('nib-status')?.textContent).toBe("Couldn't copy. Select the text and copy it.");
    expect(byTestId('nib-output')?.textContent).toBe(REWRITE);
  });

  it('CLP-14: an Incomplete rewrite isn’t copied until you tick "Allow Copy anyway"', async () => {
    const panelActions = actions();
    await rewritten(panelActions, { text: 'I have an', stopReason: 'max_tokens' });
    expect(byTestId('nib-warning')?.getAttribute('data-kind')).toBe('incomplete');
    expect(button('Copy')?.disabled).toBe(true);
    expect(byTestId('nib-step')?.textContent).toBe(
      'The rewrite was cut off. Retry, or tick "Allow Copy anyway".',
    );
    const allow = [...root.querySelectorAll('label')].find((l) =>
      l.textContent?.includes('Allow Copy anyway'),
    );
    const checkbox = allow?.querySelector('input');
    if (!checkbox) throw new Error('no "Allow Copy anyway"');
    await act(() => {
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(button('Copy')?.disabled).toBe(false);
    await press(button('Copy'));
    expect(panelActions.copy).toHaveBeenCalledWith('I have an');
  });

  it('CLP-04: a paste with no text, or only spaces, keeps the modes off and says so', async () => {
    const { connect, sent } = fakeConnect({ text: REWRITE });
    await mount(actions(), connect);
    await paste('');
    expect(byTestId('nib-no-text')?.textContent).toBe(
      'Your clipboard had no text. Copy your text in your document (Ctrl+C) first, then press Ctrl+V here.',
    );
    expect(button('Polish')?.disabled).toBe(true);

    await paste('   ');
    expect(byTestId('nib-no-text')).not.toBeNull();
    expect(button('Polish')?.disabled).toBe(true);

    await paste(PASTED);
    expect(byTestId('nib-no-text')).toBeNull();
    expect(button('Polish')?.disabled).toBe(false);
    expect(sent).toEqual([]);
  });

  it('CLP-05: over 20,000 characters says to copy a part, keeps the text and sends nothing', async () => {
    const { connect, sent } = fakeConnect({ text: REWRITE });
    await mount(actions(), connect);
    await paste('a'.repeat(20_005));
    expect(byTestId('nib-too-long')?.textContent).toBe(
      'This text is 20,005 characters long. Copy a part of up to 20,000 characters and paste it here.',
    );
    expect(box().value).toHaveLength(20_005);
    expect(sent).toEqual([]);
  });

  it('CLP-10: paste, copy, cut, typing and keys in the panel never reach the page', async () => {
    const { connect } = fakeConnect({ text: REWRITE });
    await mount(actions(), connect);
    const seen: string[] = [];
    const types = ['paste', 'copy', 'cut', 'beforeinput', 'input', 'keydown', 'keyup'];
    for (const type of types) document.addEventListener(type, () => seen.push(type));
    const area = box();
    for (const type of ['paste', 'copy', 'cut', 'beforeinput', 'input']) {
      area.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
    }
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true }));
    area.dispatchEvent(new KeyboardEvent('keyup', { key: 'v', ctrlKey: true, bubbles: true }));
    await settle();
    expect(seen).toEqual([]);
  });

  it('CLP-11: on a Mac the steps say Cmd', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_2) AppleWebKit/537.36',
    );
    const { connect } = fakeConnect({ text: REWRITE });
    await mount(actions(), connect);
    expect(byTestId('nib-step')?.textContent).toBe(
      'Copy your text in your document (Cmd+C), then press Cmd+V here.',
    );
    expect(box().placeholder).toBe('Press Cmd+V to paste your text');
  });

  it('CLP-18: the in-page Scratchpad gets the same steps and hands Copy over too', async () => {
    const panelActions = actions();
    const { connect } = fakeConnect({ text: REWRITE });
    await mount(panelActions, connect, { ...CLIPBOARD, kind: 'scratchpad' });
    expect(box().placeholder).toBe('Paste or type text here');
    expect(byTestId('nib-step')?.textContent).toBe(
      'Copy your text (Ctrl+C), then press Ctrl+V here.',
    );
    await paste(PASTED);
    await press(button('Polish'));
    expect(byTestId('nib-step')?.textContent).toBe('Press Copy, then Ctrl+V where you want it.');
    await press(button('Copy'));
    expect(panelActions.afterCopy).toHaveBeenCalledOnce();
  });

  it('the popup’s Scratchpad keeps its own wording and says Copied.', async () => {
    // The popup gives no afterCopy: Copy just says so.
    const panelActions: PanelActions = {
      copy: vi.fn(() => Promise.resolve(true)),
      openOptions: vi.fn(),
      close: vi.fn(),
    };
    const { connect } = fakeConnect({ text: REWRITE });
    await mount(panelActions, connect, { ...CLIPBOARD, kind: 'scratchpad' }, 'popup');
    expect(byTestId('nib-step')).toBeNull();
    expect(root.querySelector('.body .muted')?.textContent).toBe('Paste text, then choose a mode.');
    await paste(PASTED);
    await press(button('Polish'));
    await press(button('Copy'));
    expect(byTestId('nib-status')?.textContent).toBe('Copied.');
  });
});
