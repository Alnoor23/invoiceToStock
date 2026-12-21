import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Relative file addresses, so the same build works at the root of a site and inside a folder
  // such as /demo/invoice-to-stock/ without being rebuilt.
  base: './',
  server: {
    port: 5173,
    // In development the API runs separately; forward /api to it.
    // changeOrigin must stay false: the API refuses state-changing requests whose Origin header does not match
    // the Host it sees, and Vite's string shorthand would rewrite Host to the API's address and break sign-in.
    proxy: {
      '/api': { target: process.env.API_URL ?? 'http://localhost:3000', changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
