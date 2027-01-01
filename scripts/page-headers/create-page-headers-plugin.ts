import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

import { computePageHeaders, toHeadersFile, type PageNeeds } from './compute-page-headers.ts';

/** Cloudflare reads this file from the published folder and serves its headers. It never serves the file. */
const HEADERS_FILE = '_headers';

/** Writes a page's headers beside the built page. `vite preview` serves the page with the headers of that same file. */
export function createPageHeadersPlugin(needs: PageNeeds): Plugin {
    let apiBaseUrl: string | undefined;
    return {
        name: 'page-headers',
        configResolved({ env }) {
            apiBaseUrl = env.VITE_RALLAR_API_BASE_URL;
        },
        writeBundle: {
            // Other plugins finish the page's HTML before this.
            order: 'post',
            handler({ dir }) {
                if (!dir) {
                    throw new Error('Missing build folder for the page headers');
                }
                const html = readFileSync(join(dir, 'index.html'), 'utf8');
                writeFileSync(join(dir, HEADERS_FILE), toHeadersFile(computePageHeaders({ needs, html, apiBaseUrl })));
            }
        },
        configurePreviewServer({ config, middlewares }) {
            const file = readFileSync(resolve(config.root, config.build.outDir, HEADERS_FILE), 'utf8');
            const headers = [...file.matchAll(/^ {2}([\w-]+): (.+)$/gmu)];
            middlewares.use((_request, response, next) => {
                for (const [, name, value] of headers) {
                    response.setHeader(name, value);
                }
                next();
            });
        }
    };
}
