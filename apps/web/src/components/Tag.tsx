import { formatQuantity } from '../format';

export type TagState = 'ok' | 'low' | 'out' | 'negative';

export function tagState(quantity: number, low: boolean): TagState {
  if (quantity < 0) return 'negative';
  if (quantity === 0 && low) return 'out';
  if (low) return 'low';
  return 'ok';
}

/** Words on the tag itself, so the state never depends on colour alone. */
const NOTES: Record<TagState, string | null> = {
  ok: null,
  low: 'low',
  out: 'out',
  negative: 'check',
};

const SPOKEN: Record<TagState, string> = {
  ok: '',
  low: ', low stock',
  out: ', out of stock',
  negative: ', negative, so something was sold that was never recorded as received',
};

/** The quantity drawn as a shelf label: a big number, its unit, and a word when it needs attention. */
export function Tag({ quantity, unit, state }: { quantity: number; unit: string; state: TagState }) {
  const note = NOTES[state];
  return (
    <span className={`tag tag-${state}`}>
      <span aria-hidden="true" className="tag-face">
        <span className="tag-number">{formatQuantity(quantity)}</span>
        <span className="tag-unit">{unit}</span>
        {note && <span className="tag-note">{note}</span>}
      </span>
      <span className="visually-hidden">
        {formatQuantity(quantity)} {unit}
        {SPOKEN[state]}
      </span>
    </span>
  );
}
