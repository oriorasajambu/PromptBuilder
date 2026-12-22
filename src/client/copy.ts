/** Copies text. The modern way needs https, so there is an older one to fall back on. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;top:0;opacity:0';
    const focused = document.activeElement;
    // Inside an open dialog only its own content can take focus.
    (focused?.closest('dialog') ?? document.body).append(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    return copied;
  }
}
export const COPY_FAILED = "Couldn't copy. Select the text and copy it yourself.";
