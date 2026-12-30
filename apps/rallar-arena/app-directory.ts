import { escapeAttribute, escapeText } from 'entities';
import type { Plugin } from 'vite';

import type { PublicApp } from '../../scripts/public-apps/read-public-apps.ts';
import type { PublicGame } from '../../scripts/public-apps/read-public-games.ts';

export function appDirectory(apps: readonly PublicApp[], games: readonly PublicGame[]): Plugin {
    const catalog = JSON.stringify(
        apps.map(({ key, name, description, href }) => ({ key, name, description, href, availability: 'available' }))
    );
    const listings = apps.map((app) => toAppListing(app, games)).join('\n') ||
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
                const directory = html.includes('<!-- applications -->');
                return html.replace('<!-- navigation -->', navigation(directory))
                    .replace('<!-- applications -->', () => listings);
            }
        }
    };
}

function navigation(directory: boolean): string {
    const current = 'aria-current="page"';
    return `<header>
        <svg width="36" height="32" viewBox="0 0 36 32" aria-hidden="true">
            <path fill="currentColor" d="M0 30 15 2h7L7 30zm14 0 10-19 11 19h-8l-3-6-3 6z" />
        </svg>
        Rallar Arena
        <nav aria-label="Browse">
            <a href="/" ${directory ? '' : current}>Games</a>
            <a href="/apps/" ${directory ? current : ''}>Apps</a>
        </nav>
    </header>`;
}

function toAppListing(app: PublicApp, games: readonly PublicGame[]): string {
    const artwork = app.key === 'dropworks'
        ? '../../dropworks/public/drawbridge.jpg'
        : games.find((game) => game.href === app.href)?.artwork;
    const cover = artwork
        ? '<img alt="" src="' + escapeAttribute(artwork) + '">'
        : '<span aria-hidden="true">' + escapeText(app.name[0]) + '</span>';
    const create = ['fjordfall', 'dropworks'].includes(app.key);
    return `<article data-purpose="${create ? 'Play Create' : 'Play'}" class="${escapeAttribute(app.key)}">
        <div class="art">${cover}</div>
        <div class="info">
            <h2>${escapeText(app.name)}</h2>
            <p>${escapeText(app.description)}</p>
            <a href="${escapeAttribute(app.href)}">Open ${escapeText(app.name)}
                <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M4 12h16m-7-7 7 7-7 7" />
                </svg>
            </a>
            <button hidden>Share ${escapeText(app.name)}</button>
        </div>
    </article>`;
}
