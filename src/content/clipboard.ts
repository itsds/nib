import type { Layer } from './layer';

/**
 * Copy text for the panel's Copy button and the Applier's last resort
 * (APL-03). Uses the async Clipboard API, then `execCommand('copy')` on a
 * temporary textarea inside Nib's own Shadow DOM. Nothing is kept.
 */
export async function copyText(text: string, layer: Layer | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Not allowed here (no focus, insecure page, permissions policy): try the old way.
  }
  if (!layer) return false;
  const previous = document.activeElement;
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none;';
  layer.mount.append(area);
  area.select();
  let ok: boolean;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
  return ok;
}
