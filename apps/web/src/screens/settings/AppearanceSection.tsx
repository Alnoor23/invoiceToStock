import { ACCENTS, TEXT_SIZES, THEMES, type Appearance } from '@invoice-to-stock/shared';
import { useEffect, useState } from 'react';
import { useUpdateAppearance } from '../../api';
import { useToast } from '../../components/Toasts';

const ACCENT_LABELS: Record<Appearance['accent'], string> = {
  cobalt: 'Cobalt',
  teal: 'Teal',
  plum: 'Plum',
  rust: 'Rust',
  slate: 'Slate',
};
const THEME_LABELS: Record<Appearance['theme'], string> = { system: 'Match my device', light: 'Light', dark: 'Dark' };
const TEXT_LABELS: Record<Appearance['textSize'], string> = { normal: 'Normal', large: 'Large', larger: 'Larger' };

/** Changes show at once and are saved in the background. */
export function AppearanceSection({ appearance: saved }: { appearance: Appearance }) {
  const update = useUpdateAppearance();
  const toast = useToast();
  // The radio buttons answer the click immediately; the saved value takes over again once it changes (or a save fails).
  const [appearance, setAppearance] = useState(saved);
  useEffect(() => setAppearance(saved), [saved]);

  const change = (body: Partial<Appearance>) => {
    setAppearance((current) => ({ ...current, ...body }));
    update.mutate(body, { onError: (error) => toast.error(`Could not save that change. ${error.message}`) });
  };

  return (
    <section className="panel" aria-labelledby="appearance-title">
      <h2 id="appearance-title">Appearance</h2>
      <p>Pick what is easiest on the eyes. Changes apply straight away, for everyone who signs in to this shop.</p>

      <fieldset className="swatches">
        <legend>Accent colour</legend>
        {ACCENTS.map((accent) => (
          <label key={accent}>
            <input
              type="radio"
              name="accent"
              value={accent}
              checked={appearance.accent === accent}
              onChange={() => change({ accent })}
            />
            <span className="swatch" data-accent={accent} aria-hidden="true" />
            {ACCENT_LABELS[accent]}
          </label>
        ))}
      </fieldset>

      <fieldset className="segmented segmented-3">
        <legend>Light or dark</legend>
        {THEMES.map((theme) => (
          <label key={theme}>
            <input type="radio" name="theme" value={theme} checked={appearance.theme === theme} onChange={() => change({ theme })} />
            {THEME_LABELS[theme]}
          </label>
        ))}
      </fieldset>

      <fieldset className="segmented segmented-3">
        <legend>Text size</legend>
        {TEXT_SIZES.map((textSize) => (
          <label key={textSize}>
            <input
              type="radio"
              name="textSize"
              value={textSize}
              checked={appearance.textSize === textSize}
              onChange={() => change({ textSize })}
            />
            {TEXT_LABELS[textSize]}
          </label>
        ))}
      </fieldset>
    </section>
  );
}
