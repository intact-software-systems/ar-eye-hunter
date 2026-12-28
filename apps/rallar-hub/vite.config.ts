import { escapeAttribute, escapeText } from 'entities';
import { defineConfig } from 'vite';

import { pageBundleAlias } from '../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { readPublicApps, type PublicApp } from '../../scripts/public-apps/read-public-apps.ts';

export default defineConfig({
    resolve: { alias: pageBundleAlias },
    server: { port: 5383, strictPort: true },
    plugins: [{
        name: 'rallar-hub',
        transformIndexHtml(html) {
            const listings = readPublicApps().map(toAppListing).join('\n');
            return html.replace('<!-- applications -->', () => listings);
        }
    }]
});

function toAppListing(app: PublicApp): string {
    return `<article class="${escapeAttribute(app.key)}">
        <h2>${escapeText(app.name)}</h2>
        <p>${escapeText(app.description)}</p>
        <a href="${escapeAttribute(app.href)}">Open ${escapeText(app.name)}
            <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 19 19 5M5 5h14v14" />
            </svg>
        </a>
    </article>`;
}
