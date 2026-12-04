import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Parity tests import the app's own modules from ../src; their only npm dependency is ts-fsrs.
const tsFsrs = fileURLToPath(new URL('./node_modules/ts-fsrs', import.meta.url));

export default defineConfig({
  resolve: { alias: { 'ts-fsrs': tsFsrs } },
  test: {
    include: ['test/**/*.unit.ts'],
    environment: 'node',
  },
});
