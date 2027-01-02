import { defineConfig } from '@playwright/test';

import { API_ORIGIN, PAGE_ORIGIN } from './scripts/local-addresses.ts';

export default defineConfig({
    testDir: './browser',
    outputDir: '../../tmp/rallar-stage-playwright',
    workers: 1,
    timeout: 90_000,
    expect: { timeout: 20_000 },
    use: {
        baseURL: PAGE_ORIGIN,
        actionTimeout: 20_000,
        trace: 'off',
        screenshot: 'off',
        video: 'off'
    },
    webServer: [
        { command: 'npm run start:rallar', url: API_ORIGIN + '/api/config' },
        { command: 'npm run dev', url: PAGE_ORIGIN }
    ]
});
