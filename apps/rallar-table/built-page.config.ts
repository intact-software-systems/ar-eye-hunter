import { defineConfig } from '@playwright/test';

import { apiServer, baseURL, browserArguments, pageEnvironment } from './playwright.config.ts';

/** The page as it is deployed, with its headers; the other browser tests run on the development server. */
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
        env: pageEnvironment
    }]
});
