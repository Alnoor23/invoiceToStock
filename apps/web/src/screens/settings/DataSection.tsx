import { useState } from 'react';
import { apiUrl } from '../../api';

type Separator = 'semicolon' | 'comma';

const FILES = [
  { name: 'stock', label: 'Stock now', hint: 'Every product and how many you have' },
  { name: 'products', label: 'Products', hint: 'The product list, with barcodes and minimums' },
  { name: 'movements', label: 'Stock history', hint: 'Every change to stock, newest first' },
] as const;

export function DataSection() {
  const [separator, setSeparator] = useState<Separator>('semicolon');

  return (
    <section className="panel" aria-labelledby="data-title">
      <h2 id="data-title">Your data</h2>
      <p>Download your records as spreadsheets. They are yours: there is no lock-in.</p>

      <fieldset className="segmented">
        <legend>Spreadsheet format</legend>
        <label>
          <input type="radio" name="separator" checked={separator === 'semicolon'} onChange={() => setSeparator('semicolon')} />
          Excel in Portugal, Spain or France
        </label>
        <label>
          <input type="radio" name="separator" checked={separator === 'comma'} onChange={() => setSeparator('comma')} />
          Other programs
        </label>
      </fieldset>

      <ul className="downloads">
        {FILES.map((file) => (
          <li key={file.name}>
            <a className="button button-small" href={apiUrl(`/api/export/${file.name}.csv?separator=${separator}`)} download>
              Download {file.label.toLowerCase()}
            </a>
            <span className="fine-print">{file.hint}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
