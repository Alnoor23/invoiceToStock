import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ApiRequestError } from './api';

/** A value that only changes once the input has been still for `delay` ms (for search boxes). */
export function useDebounced<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** The current time, refreshed every `interval` ms. */
export function useNow(interval = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(timer);
  }, [interval]);
  return now;
}

export const ROUTES = ['stock', 'scan', 'insights', 'products', 'suppliers', 'settings'] as const;
export type Route = (typeof ROUTES)[number];

export interface Where {
  route: Route;
  /** What follows the tab in the address, such as the id of the invoice open under Scan (#/scan/<id>). */
  param: string | null;
}

/** The address (#/scan/abc) as a tab and an optional id. Anything unknown opens the first tab. */
export function parseHash(hash: string): Where {
  const [name = '', param = ''] = hash.replace(/^#\/?/, '').split('/');
  // "Account" moved into Settings; old bookmarks still land in the right place.
  if (name === 'account') return { route: 'settings', param: null };
  const route = (ROUTES as readonly string[]).includes(name) ? (name as Route) : 'stock';
  return { route, param: route === 'scan' && /^[0-9a-f-]{36}$/i.test(param) ? param.toLowerCase() : null };
}

const subscribe = (notify: () => void) => {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
};

/** Which tab is open, kept in the address (#/products) so reloads and the back button work. */
export function useWhere(): Where {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => '');
  return useMemo(() => parseHash(hash), [hash]);
}

export const useRoute = (): Route => useWhere().route;

/**
 * Runs one request from a form and keeps track of it: whether it is running, and what the server
 * said was wrong (a message for the whole form, and a message per field).
 */
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiRequestError | null>(null);

  const run = useCallback(async <T,>(task: () => Promise<T>): Promise<T | undefined> => {
    setPending(true);
    setError(null);
    try {
      return await task();
    } catch (caught) {
      setError(
        caught instanceof ApiRequestError
          ? caught
          : new ApiRequestError(0, 'unknown', 'Something went wrong. Try again.'),
      );
      return undefined;
    } finally {
      setPending(false);
    }
  }, []);

  /** Show a problem found in the browser, before anything is sent. */
  const fail = useCallback((fields: Record<string, string>) => {
    setError(new ApiRequestError(400, 'validation_error', 'Some fields need attention', fields));
  }, []);

  return {
    run,
    fail,
    pending,
    fieldError: (name: string): string | undefined => error?.fields?.[name],
    /** A problem that belongs to the whole form rather than one field. */
    formError: error && (!error.fields || error.fields._ !== undefined) ? (error.fields?._ ?? error.message) : null,
    error,
  };
}
