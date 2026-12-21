import { z } from 'zod';

/**
 * Zod normally tests whether the page may run `new Function` and quietly falls back when it may not. The app's
 * Content-Security-Policy forbids that, so the test would log a policy violation on every page load.
 * This turns the test off; validation behaves the same, just without the speed-up.
 *
 * Zod runs the test when schemas are built, which happens as soon as the shared package is imported,
 * so main.tsx has to import this file before anything else.
 */
z.config({ jitless: true });
