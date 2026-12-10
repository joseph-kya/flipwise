import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { deckMakerAssets } from './build/deckMakerAssets';
import { serviceWorker } from './build/serviceWorker';

/** BASE_PATH lets the same build run at a sub-path (GitHub Pages: /flipwise/). Dev stays at /. */
const base = (() => {
  const raw = process.env.BASE_PATH?.trim();
  if (!raw) return '/';
  return `/${raw.replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/$/, '/');
})();

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  base,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [tailwindcss(), deckMakerAssets(), serviceWorker()],
  // mcp-auth.html: standalone sign-in hand-off page for the remote MCP Worker (mcp/worker).
  build: {
    // Keep WebP game art as external hashed files so it stays out of the precached JS bundle and lazy-loads.
    assetsInlineLimit: (filePath) => (filePath.endsWith('.webp') ? false : undefined),
    rollupOptions: { input: { main: 'index.html', mcpAuth: 'mcp-auth.html' } },
  },
});
