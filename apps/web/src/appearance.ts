import { DEFAULT_APPEARANCE, type Appearance } from '@invoice-to-stock/shared';

/**
 * Puts the owner's choices on <html>, where the stylesheet reads them (data-theme, data-accent, data-text).
 * "system" and "normal" leave the attribute off, so the browser's own settings apply.
 */
export function applyAppearance(appearance: Appearance = DEFAULT_APPEARANCE): void {
  const root = document.documentElement;
  const set = (name: string, value: string | undefined) => {
    if (value === undefined) delete root.dataset[name];
    else root.dataset[name] = value;
  };
  set('theme', appearance.theme === 'system' ? undefined : appearance.theme);
  set('accent', appearance.accent);
  set('text', appearance.textSize === 'normal' ? undefined : appearance.textSize);
}
