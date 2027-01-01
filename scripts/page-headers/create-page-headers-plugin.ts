import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

import {
    computePageHeaders,
    resolveKeptFiles,
    toAddressHeaders,
    toHeadersFile,
    type PageNeeds
} from './compute-page-headers.ts';

/** Cloudflare reads this file from the published folder and serves its headers. It never serves the file. */
const HEADERS_FILE = '_headers';

/** Writes a page's headers beside the built page. `vite preview` answers each address with its headers from that same file. */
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
            handler({ dir }, bundle) {
                if (!dir) {
                    throw new Error('Missing build folder for the page headers');
                }
                const html = readFileSync(join(dir, 'index.html'), 'utf8');
                const headers = computePageHeaders({ needs, html, apiBaseUrl });
                const keptFiles = resolveKeptFiles(html, Object.keys(bundle));
                writeFileSync(join(dir, HEADERS_FILE), toHeadersFile(headers, keptFiles));
            }
        },
        configurePreviewServer({ config, middlewares }) {
            const file = readFileSync(resolve(config.root, config.build.outDir, HEADERS_FILE), 'utf8');
            middlewares.use((request, response, next) => {
                const [address] = (request.url ?? '/').split('?');
                response.setHeaders(new Headers(toAddressHeaders(file, address)));
                next();
            });
        }
    };
}
