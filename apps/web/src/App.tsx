import type { SessionState } from '@invoice-to-stock/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { DEFAULT_APPEARANCE } from '@invoice-to-stock/shared';
import { SESSION_KEY, useLogout, useSession } from './api';
import { applyAppearance } from './appearance';
import { formatRemaining } from './format';
import { ROUTES, useNow, useWhere, type Route } from './hooks';
import { DemoLanding, LoginScreen, SetupScreen } from './screens/AuthScreens';
import { InsightsScreen } from './screens/InsightsScreen';
import { InvoiceScreen } from './screens/InvoiceScreen';
import { ProductsScreen } from './screens/ProductsScreen';
import { ScanScreen } from './screens/ScanScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { StockScreen } from './screens/StockScreen';
import { SuppliersScreen } from './screens/SuppliersScreen';

type Authenticated = Extract<SessionState, { state: 'authenticated' }>;

const TITLES: Record<Route, string> = {
  stock: 'Stock',
  scan: 'Scan',
  insights: 'Insights',
  products: 'Products',
  suppliers: 'Suppliers',
  settings: 'Settings',
};

export function App() {
  const session = useSession();

  // The look follows the signed-in shop; signed-out screens use the defaults.
  const appearance = session.data?.state === 'authenticated' ? session.data.workspace.appearance : DEFAULT_APPEARANCE;
  useEffect(() => {
    applyAppearance(appearance);
  }, [appearance]);

  if (session.isPending) return <p className="boot" role="status">Loading…</p>;

  if (session.isError || !session.data) {
    return (
      <main className="auth" id="content">
        <p className="wordmark">Invoice to Stock</p>
        <h1>Cannot reach the server</h1>
        <p className="lead">{session.error?.message ?? 'Something went wrong.'}</p>
        <button type="button" className="button button-primary" onClick={() => void session.refetch()}>
          Try again
        </button>
      </main>
    );
  }

  switch (session.data.state) {
    case 'setup_required':
      return <SetupScreen />;
    case 'login_required':
      return <LoginScreen />;
    case 'demo_available':
      return <DemoLanding />;
    case 'authenticated':
      return <Shell session={session.data} />;
  }
}

function Shell({ session }: { session: Authenticated }) {
  const { route, param } = useWhere();
  const firstRender = useRef(true);

  // After switching tab, move focus to the new page heading so screen readers announce it.
  useEffect(() => {
    document.title = `${TITLES[route]} - ${session.workspace.name}`;
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    document.querySelector<HTMLElement>('main h1')?.focus();
  }, [route, param, session.workspace.name]);

  // On a phone the tabs scroll sideways, so the open one is brought into view.
  useEffect(() => {
    document.querySelector<HTMLElement>('.bar nav a[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [route]);

  const skip = (event: React.MouseEvent) => {
    // The address already uses the hash for tabs, so the skip link moves focus instead of following a link.
    event.preventDefault();
    document.getElementById('content')?.focus();
  };

  return (
    <>
      <a className="skip-link" href={`#/${route}`} onClick={skip}>Skip to content</a>
      <header className="bar">
        <div className="bar-inner">
          <p className="shop">{session.workspace.name}</p>
          <nav aria-label="Main">
            {ROUTES.map((name) => (
              <a key={name} href={`#/${name}`} aria-current={route === name ? 'page' : undefined}>
                {TITLES[name]}
              </a>
            ))}
          </nav>
        </div>
      </header>
      {session.workspace.expiresAt && <DemoBanner expiresAt={Date.parse(session.workspace.expiresAt)} />}
      <main className={route === 'scan' && param ? 'page page-wide' : 'page'} id="content" tabIndex={-1}>
        {route === 'stock' && <StockScreen />}
        {route === 'scan' && (param ? <InvoiceScreen key={param} id={param} /> : <ScanScreen demo={session.user.role === 'demo'} />)}
        {route === 'insights' && <InsightsScreen demo={session.user.role === 'demo'} />}
        {route === 'products' && <ProductsScreen />}
        {route === 'suppliers' && <SuppliersScreen />}
        {route === 'settings' && <SettingsScreen session={session} />}
      </main>
    </>
  );
}

function DemoBanner({ expiresAt }: { expiresAt: number }) {
  const now = useNow();
  const client = useQueryClient();
  const logout = useLogout();
  const remaining = expiresAt - now;

  useEffect(() => {
    if (remaining <= 0) void client.invalidateQueries({ queryKey: SESSION_KEY });
  }, [remaining, client]);

  return (
    <div className="demo-banner" role="status">
      <p>
        You are in a demo shop with made-up data. It will be deleted in {formatRemaining(remaining)}.
      </p>
      <button type="button" className="link-button" disabled={logout.isPending} onClick={() => logout.mutate()}>
        End demo now
      </button>
    </div>
  );
}
