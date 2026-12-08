/**
 * Saving and opening files from the options page (tasks 4.3, 4.7, 4.8).
 * Files are made in the page and saved through the browser's download; Nib
 * has no `downloads` permission (PLAN 3.9).
 */

export function downloadText(name: string, text: string, type = 'text/plain'): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Give the download a moment to start before the address goes.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function readTextFile(file: File): Promise<string> {
  return file.text();
}
