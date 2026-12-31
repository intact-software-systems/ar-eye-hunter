import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import * as playwright from '@playwright/test';
import {
    build,
    preview,
    type Plugin
} from 'vite';

export const appRoot = join(import.meta.dirname, '../..');

interface LibraryFixtures {
    readonly library: {
        readonly launch: string;
        readonly outDir: string;
        /** Paths of release files answered with a body, in order. Revalidated files are absent. */
        readonly downloads: string[];
    };
    readonly installedPhone: playwright.Page;
}

export const test = playwright.test.extend<LibraryFixtures>({
    library: [async ({}, use, testInfo) => {
        const outDir = testInfo.outputPath('dist');
        await build({ root: appRoot, build: { outDir }, logLevel: 'error' });
        const downloads: string[] = [];
        const server = await preview({
            root: appRoot,
            logLevel: 'silent',
            build: { outDir },
            plugins: [cloudflareAssets(outDir, downloads)],
            preview: { host: '127.0.0.1', port: 0, proxy: {} }
        });
        try {
            const launch = server.resolvedUrls?.local[0];
            if (!launch) {
                throw new Error('No local preview URL');
            }
            await use({ launch, outDir, downloads });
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

// Vite derives ETags from modification times, so a rebuild would invalidate every file.
// Cloudflare derives them from content.
function cloudflareAssets(outDir: string, downloads: string[]): Plugin {
    return {
        name: 'cloudflare-assets',
        configurePreviewServer(server) {
            server.middlewares.use(async (request, response, next) => {
                const { pathname } = new URL(request.url ?? '/', 'http://localhost');
                const file = pathname === '/' ? '/index.html' : pathname;
                const content = await readFile(join(outDir, file)).catch(() => undefined);
                if (!content) {
                    next();
                    return;
                }
                const etag = `"${createHash('sha256').update(content).digest('hex')}"`;
                response.setHeader('ETag', etag);
                response.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
                if (request.headers['if-none-match'] === etag) {
                    response.writeHead(304).end();
                    return;
                }
                downloads.push(pathname);
                request.url = file;
                next();
            });
        }
    };
}
