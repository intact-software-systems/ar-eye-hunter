import { join } from 'node:path';

import * as playwright from '@playwright/test';
import { build, preview } from 'vite';

export const appRoot = join(import.meta.dirname, '../..');

interface LibraryFixtures {
    readonly library: {
        readonly launch: string;
        readonly outDir: string;
    };
    readonly installedPhone: playwright.Page;
}

export const test = playwright.test.extend<LibraryFixtures>({
    library: [async ({}, use, testInfo) => {
        const outDir = testInfo.outputPath('dist');
        await build({ root: appRoot, build: { outDir }, logLevel: 'error' });
        const server = await preview({
            root: appRoot,
            logLevel: 'silent',
            build: { outDir },
            preview: { host: '127.0.0.1', port: 0, proxy: {} }
        });
        try {
            const launch = server.resolvedUrls?.local[0];
            if (!launch) {
                throw new Error('No local preview URL');
            }
            await use({ launch, outDir });
        }
        finally {
            await server.close();
        }
    }, { timeout: 90000 }],
    installedPhone: async ({ library, page }, use) => {
        await page.setViewportSize({ width: 320, height: 700 });
        await page.goto(library.launch);
        await playwright.expect.poll(() =>
            page.evaluate(async () => !!navigator.serviceWorker.controller && !!await caches.match('/'))
        ).toBe(true);
        await use(page);
    }
});
