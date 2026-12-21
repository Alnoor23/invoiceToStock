import type { ReactNode } from 'react';

/** A link to another website. It opens in a new tab, and says so for people who cannot see the icon. */
export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="visually-hidden"> (opens in a new tab)</span>
    </a>
  );
}
