import { defineConfig } from '@playwright/test';

import { apiServer, baseURL, browserArguments, pageEnvironment } from './playwright.config.ts';

/**
 * The page as it is deployed, with its headers and without Game Night and parties, and with nearby tables on. The other
 * browser tests run on the development server with everything on.
 */
export default defineConfig({
    expect: { timeout: 10000 },
    testDir: '../../tests/playwright/rallar-table',
    outputDir: '../../tmp/rallar-table-built-page',
    use: {
        baseURL,
        actionTimeout: 12000,
        viewport: { width: 1440, height: 900 },
        // The complete Chromium shows a camera of its own, which its headless shell lacks, and the page's headers still decide whether it may be used.
        channel: 'chromium',
        permissions: ['camera'],
        launchOptions: { args: [...browserArguments, '--use-fake-device-for-media-stream'] }
    },
    webServer: [apiServer, {
        command: 'vite build --emptyOutDir --outDir ../../tmp/rallar-table-browser && ' +
            'vite preview --outDir ../../tmp/rallar-table-browser --host 127.0.0.1 --port 5281 --strictPort',
        url: baseURL,
        env: {
            ...pageEnvironment,
            VITE_GAME_NIGHT: 'false',
            VITE_TABLE_MATCHMAKING: 'false',
            VITE_TABLE_PARTIES: 'false'
        }
    }]
});
