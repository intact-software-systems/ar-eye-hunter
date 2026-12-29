import { escapeAttribute, escapeText } from 'entities';
import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';

import { readWebTargets } from '../../scripts/public-apps/read-web-targets.ts';

import navigation from '../rallar-table/public-navigation.json' with { type: 'json' };
import { readHubCatalog } from './read-hub-catalog.ts';

const withdrawn = (process.env.HUB_WITHDRAWN_APPS ?? '').split(',').map((app) => app.trim());
const { entries, unclassified } = readHubCatalog(readWebTargets(), withdrawn, navigation.published === true);
const catalog = JSON.stringify(entries);
for (const key of unclassified) {
    console.warn('Unclassified app omitted from Hub', key);
}

export default defineConfig({
    appType: 'mpa',
    resolve: { alias: pageBundleAlias },
    server: { port: 5383, strictPort: true },
    plugins: [{
        name: 'rallar-hub',
        generateBundle() {
            this.emitFile({ type: 'asset', fileName: 'catalog.json', source: catalog });
        },
        configureServer(server) {
            server.middlewares.use('/catalog.json', (_request, response) => {
                response.setHeader('Content-Type', 'application/json');
                response.end(catalog);
            });
        },
        transformIndexHtml: {
            order: 'pre',
            handler(html) {
                const listings = entries.map(toAppListing).join('\n');
                return html.replace('<!-- applications -->', () => listings);
            }
        }
    }]
});

const covers = new Map([
    ['rallar-table', '../rallar-table/public/checkers.webp'],
    ['relic-hunters-v1', '../relic-hunters-v1/public/relic-opening.png'],
    ['dropworks', '../dropworks/public/drawbridge.jpg']
]);

function toAppListing(app: (typeof entries)[number]): string {
    const artwork = covers.get(app.key);
    const cover = artwork
        ? '<img alt="" src="' + artwork + '">'
        : '<span aria-hidden="true">' + escapeText(app.name[0]) + '</span>';
    const purpose = app.key === 'rallar-platform' ? 'Learn' : 'Play';
    const create = ['fjordfall', 'dropworks'].includes(app.key);
    return `<article data-purpose="${create ? 'Play Create' : purpose}" class="${escapeAttribute(app.key)}">
        <div class="cover">${cover}</div>
        <h2>${escapeText(app.name)}</h2>
        ${app.availability === 'preview' ? '<strong>Preview</strong>' : ''}
        <p>${escapeText(app.description)}</p>
        <a href="${escapeAttribute(app.href)}">Open ${escapeText(app.name)}
            <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 19 19 5M5 5h14v14" />
            </svg>
        </a>
        ${
        app.howItWorks ? '<a class="explanation" href="' + escapeAttribute(app.howItWorks) + '">How it works</a>' : ''
    }
        <button hidden>Share ${escapeText(app.name)}</button>
    </article>`;
}
