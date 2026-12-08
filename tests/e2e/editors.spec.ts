import type { AdapterInfo, AdapterText } from '../../src/content/test-hook';
import { EDITORS, editorAdapter } from './editors';
import { expect, test } from './fixtures';
import { openSite, serveFixtures, topHook } from './sites';

/**
 * Every real editor library (task 2.9): Nib finds the field, recognises the
 * editor's quirk and reads exactly the text you see, with each paragraph
 * as its own segment, emoji and RTL text kept, the no-break space read as a
 * space and a mention chip as one opaque character (FLD-16).
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

for (const editor of EDITORS) {
  test(`TXT-01, TXT-02, TXT-04, TXT-14, FLD-16: ${editor.fixture} is read exactly, paragraph by paragraph`, async ({
    context,
    extensionId,
    serviceWorker,
    setScenario,
  }) => {
    const page = await openSite(
      { context, extensionId, serviceWorker, setScenario },
      editor.fixture,
      [],
    );
    const adapter = await editorAdapter(page, serviceWorker, editor.selector);
    expect(adapter).toMatchObject({ kind: 'contenteditable', quirk: editor.quirk });
    const text = await topHook<AdapterText>(serviceWorker, page, 'text', adapter.index);
    expect(text.text).toBe(editor.lines.join('\n'));
    expect(text.paragraphs).toEqual(editor.lines);
  });
}

test('ProseMirror (claude.ai style) is recognised and read block by block', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'prosemirror',
    [],
  );
  const adapter = await editorAdapter(page, serviceWorker, '#pm');
  expect(adapter.quirk).toBe('prosemirror');
  const text = await topHook<AdapterText>(serviceWorker, page, 'text', adapter.index);
  expect(text.paragraphs).toEqual([
    'i has a apple. Their going to the park.',
    'second paragraph has a error.',
  ]);
});

test('TXT-12, TXT-13, FLD-07, SITE-GM-02, SITE-GM-03: Gmail-like compose leaves out the grey suggestion, the signature and the quoted reply', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'gmail-like',
    [],
  );
  const first = await editorAdapter(page, serviceWorker, '#body-1');
  expect(first.quirk).toBe('gmail');
  const text = await topHook<AdapterText>(serviceWorker, page, 'text', first.index);
  expect(text.paragraphs).toEqual([
    'hi sam, can we meet tomorow at 3 pm?',
    'I has the the agenda ready.',
  ]);

  // FLD-07: a second window takes focus while it is still fading in; Nib
  // attaches once it shows. It is its own field, and closing it disposes of it.
  await page.locator('#new-message').click();
  const second = await editorAdapter(page, serviceWorker, '#body-2');
  expect(second.index).not.toBe(first.index);
  await page.getByRole('button', { name: 'Close message 2' }).click();
  await expect
    .poll(async () => (await topHook<AdapterInfo[]>(serviceWorker, page, 'history'))[second.index])
    .toMatchObject({ destroyed: true, watching: 0 });
  expect((await topHook<AdapterInfo[]>(serviceWorker, page, 'history'))[first.index]).toMatchObject(
    { destroyed: false },
  );
});
