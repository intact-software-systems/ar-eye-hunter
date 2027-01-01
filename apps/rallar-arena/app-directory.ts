import { escapeAttribute, escapeText } from 'entities';
import type { Plugin } from 'vite';

import type { PublicApp } from '../../scripts/public-apps/read-public-apps.ts';
import type { PublicGame } from '../../scripts/public-apps/read-public-games.ts';

export function appDirectory(apps: readonly PublicApp[], games: readonly PublicGame[]): Plugin {
    const directory = apps.toSorted((a, b) => Number(b.key === 'rallar-table') - Number(a.key === 'rallar-table'));
    const catalog = JSON.stringify(
        directory.map(({ key, name, description, href }) => ({
            key,
            name,
            description,
            href,
            availability: 'available'
        }))
    );
    const listings = directory.map((app) => toAppListing(app, games)).join('\n') ||
        '<p>No apps are currently available.</p>';
    return {
        name: 'arena-app-directory',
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
                return html.replace('<!-- applications -->', () => listings);
            }
        }
    };
}

function toAppListing(app: PublicApp, games: readonly PublicGame[]): string {
    const artwork = app.key === 'dropworks'
        ? '../../dropworks/src/pictures/drawbridge.webp'
        : games.find((game) => game.href === app.href)?.artwork;
    const cover = artwork
        ? '<img loading="lazy" alt="" src="' + escapeAttribute(artwork) + '">'
        : '<span class="monogram" aria-hidden="true">' + escapeText(app.name[0]) + '</span>';
    const create = ['fjordfall', 'dropworks'].includes(app.key);
    return `<article data-purpose="${create ? 'Play Create' : 'Play'}" class="catalogue-card ${
        escapeAttribute(app.key)
    }">
        <div class="catalogue-cover">
            ${cover}
            <div class="catalogue-caption">
                <small>${create ? 'Play · Create' : 'Play'}</small>
                <h2>${escapeText(app.name)}</h2>
                <p>${escapeText(app.description)}</p>
                <a class="catalogue-action" href="${escapeAttribute(app.href)}">Open ${escapeText(app.name)}</a>
                <button hidden>Share ${escapeText(app.name)}</button>
            </div>
        </div>
    </article>`;
}
