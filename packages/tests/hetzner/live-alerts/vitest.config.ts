import path from 'node:path';

import { defineConfig } from 'vitest/config';

export default defineConfig({
    root: path.resolve(import.meta.dirname, '../../../..'),
    test: {
        include: ['packages/tests/hetzner/live-alerts/**/*.test.ts'],
        fileParallelism: false,
        // Each test starts from the servers the one before left running.
        bail: 1,
        // The times of the messages are the evidence, also when every test passes.
        silent: false,
        testTimeout: 1_200_000,
        hookTimeout: 180_000
    }
});
