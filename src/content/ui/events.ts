/** Only real clicks and key presses: page scripts can't drive Nib's buttons. */
export function trusted(handler: () => void) {
  return (event: Event) => {
    if (event.isTrusted) handler();
  };
}
