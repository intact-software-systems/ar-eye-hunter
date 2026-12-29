import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { publicRoot } from '../../scripts/public-apps/public-root.ts';
import { readWebTargets } from '../../scripts/public-apps/read-web-targets.ts';

import navigation from '../rallar-table/public-navigation.json' with { type: 'json' };
import config from './cloudflare.config.ts';
import { readGuide } from './read-guide.ts';

const index = readFileSync(new URL('../../examples/README.md', import.meta.url), 'utf8');
const { lesson, files, allApps } = readGuide(index, readWebTargets(), navigation.published === true);
const pages = ['index.html', 'agents/index.html'];
const demo = Boolean(lesson) && process.env.PLATFORM_DEMO === 'local';
if (demo) {
    pages.push('demo/index.html');
}
if (lesson) {
    pages.push('connect/index.html');
}

export default defineConfig({
    appType: 'mpa',
    resolve: {
        alias: {
            ...pageBundleAlias,
            ...Object.fromEntries(
                ['shared', 'shared-web', 'shared-graph', 'shared-react'].map(
                    (name) => ['@' + name, resolve(import.meta.dirname, '../../packages', name)]
                )
            )
        }
    },
    server: {
        port: 5385,
        strictPort: true,
        proxy: demo ? { '/api': { target: 'http://127.0.0.1:18385', ws: true } } : undefined
    },
    build: {
        rolldownOptions: { input: pages.map((page) => resolve(import.meta.dirname, page)) }
    },
    plugins: [{
        name: 'public-guide',
        transformIndexHtml: {
            order: 'pre',
            handler(html, context) {
                const path = context.path.replace(/index\.html$/, '');
                const canonical = new URL(path, publicRoot(config.worker.name));
                const document = path === '/connect/' && lesson ? lesson.html : html;
                const published = lesson
                    ? document
                    : document.replace(
                        /<!-- guide-start -->[\s\S]*?<!-- guide-end -->/,
                        '<main><h1>Rallar Platform</h1></main>'
                    );
                const links = published.replace(
                    '<!-- guide-link -->',
                    lesson ? '<a href="/connect/">Developer guide ↗</a>' : ''
                ).replace('<!-- all-apps -->', allApps);
                return links.replace('<!-- demo -->', demo ? '<a class="action" href="/demo/">Try it</a>' : '').replace(
                    '<!-- task-summary -->',
                    () => lesson?.summary ?? '<p>No published lessons.</p>'
                )
                    .replace('</head>', '<link rel="canonical" href="' + canonical.href + '"></head>');
            }
        },
        generateBundle() {
            for (const [route, source] of files) {
                this.emitFile({ type: 'asset', fileName: route.slice(1), source });
            }
        },
        configureServer(server) {
            server.middlewares.use((request, response, next) => {
                const path = request.url?.split('?')[0] ?? '';
                if ((!lesson && path.startsWith('/connect/')) || (!demo && path.startsWith('/demo/'))) {
                    response.writeHead(404).end();
                    return;
                }
                const source = files.get(path);
                if (source === undefined) {
                    next();
                    return;
                }
                const mime = path.endsWith('.md') ? 'text/markdown' : path.endsWith('.json')
                    ? 'application/json'
                    : path.endsWith('.xml')
                    ? 'application/xml'
                    : 'text/plain';
                response.setHeader('Content-Type', mime + '; charset=utf-8');
                response.end(source);
            });
        }
    }]
});
