import { defineConfig } from '@playwright/test';

import { devPort } from './vite.config.ts';

const baseURL = `http://127.0.0.1:${devPort}`;

export default defineConfig({
    testDir: './browser',
    outputDir: '../../tmp/rallar-cards-playwright',
    use: {
        baseURL,
        launchOptions: { executablePath: process.env.CHROMIUM_PATH }
    },
    webServer: {
        command: 'npm run dev -- --host 127.0.0.1',
        url: baseURL
    }
});
