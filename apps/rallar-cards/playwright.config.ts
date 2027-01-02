import { defineConfig } from '@playwright/test';

import { devPort } from './vite.config.ts';

process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';
const baseURL = `http://127.0.0.1:${devPort}`;

export default defineConfig({
    testDir: './browser',
    workers: 1,
    outputDir: '../../tmp/rallar-cards-playwright',
    expect: { timeout: 15000 },
    use: {
        baseURL,
        actionTimeout: 45000,
        launchOptions: { executablePath: process.env.CHROMIUM_PATH }
    },
    // The match restarts its API, so it starts that one itself.
    webServer: {
        command: 'vite build && vite preview --host 127.0.0.1 --port ' + devPort,
        url: baseURL
    }
});
