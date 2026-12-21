import { formatEuros } from '../../format';
import { sampleImageUrl, useSamples } from '../../api';

/**
 * The demo's three sample invoices. A visitor has no AI key, so these are how they see the whole flow: each one is
 * scanned exactly like a photo of their own, and the reading is a saved one.
 */
export function Samples({ busy, onPick }: { busy: boolean; onPick: (id: string, title: string) => void }) {
  const samples = useSamples(true);
  if (!samples.data || samples.data.length === 0) return null;

  return (
    <section aria-labelledby="samples-title" className="samples-section">
      <h2 className="subhead" id="samples-title">Try it with a sample invoice</h2>
      <p className="fine-print">
        The suppliers and products are made up. A sample is scanned the way your own photo would be, but its reading was saved earlier, so
        the demo needs no AI key.
      </p>
      <ul className="samples">
        {samples.data.map((sample) => (
          <li key={sample.id} className="sample">
            <img src={sampleImageUrl(sample.id, true)} alt="" width={480} height={679} loading="lazy" decoding="async" />
            <div className="sample-body">
              <h3>{sample.title}</h3>
              <p className="sample-from">
                {sample.supplierName}, {sample.lines} lines, {formatEuros(sample.grossCents)}
              </p>
              <p>{sample.blurb}</p>
              <p className="sample-try">{sample.tryThis}</p>
              <button type="button" className="button" disabled={busy} onClick={() => onPick(sample.id, sample.title)}>
                Open this invoice<span className="visually-hidden"> ({sample.title})</span>
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
