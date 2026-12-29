import path from 'node:path';

import { defineConfig } from 'vitest/config';

export default defineConfig({
    root: path.resolve(import.meta.dirname, '../../../..'),
    test: {
        include: ['packages/tests/hetzner/live-alerts/**/*.test.ts'],
        fileParallelism: false,
        testTimeout: 600_000,
        hookTimeout: 180_000
    }
});
