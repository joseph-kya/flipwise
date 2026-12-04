import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const tsFsrs = fileURLToPath(new URL('./node_modules/ts-fsrs', import.meta.url));

export default defineConfig({
  resolve: { alias: { 'ts-fsrs': tsFsrs } },
  test: {
    include: ['test/**/*.emulator.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
