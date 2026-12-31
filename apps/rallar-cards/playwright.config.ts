import { defineConfig } from '@playwright/test';

import { devPort } from './vite.config.ts';

process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';
const baseURL = `http://127.0.0.1:${devPort}`;

export default defineConfig({
    testDir: './browser',
    ...(process.env.CARDS_NIGHT ? { testMatch: '**/game-night.spec.ts' } : { testIgnore: '**/game-night.spec.ts' }),
    outputDir: '../../tmp/rallar-cards-playwright',
    expect: { timeout: 15000 },
    use: {
        baseURL,
        launchOptions: { executablePath: process.env.CHROMIUM_PATH }
    },
    webServer: [
        ...(process.env.CARDS_RECOVERY || process.env.CARDS_NIGHT
            ? []
            : [{ command: 'npm run dev:api', url: 'http://127.0.0.1:18381/api/config' }]),
        {
            env: { VITE_CARDS_EIGHTS: process.env.CARDS_RECOVERY || process.env.CARDS_NIGHT ? 'false' : 'true' },
            command: 'vite build && vite preview --host 127.0.0.1 --port ' + devPort,
            url: baseURL
        }
    ]
});
