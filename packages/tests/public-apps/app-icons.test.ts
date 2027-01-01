import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { readWebTargets } from '../../../scripts/public-apps/read-web-targets.ts';

const APPS = join(import.meta.dirname, '../../../apps');
const pages = readWebTargets().flatMap(({ app }) =>
    ['index.html', 'apps/index.html']
        .filter((page) => existsSync(join(APPS, app, page)))
        .map((page) => ({ app, page }))
);

describe.each(pages)('$app/$page', ({ app, page }) => {
    it('names a tab icon that exists', () => {
        expect(readLinkedFile(app, page, 'icon')).toBeDefined();
    });

    // A phone rounds the picture itself and paints transparent pixels black.
    it('names an opaque 180 pixel home-screen icon', async () => {
        const icon = readLinkedFile(app, page, 'apple-touch-icon');
        expect(icon).toBeDefined();
        expect(await sharp(icon).metadata()).toMatchObject({ format: 'png', width: 180, height: 180 });
        expect((await sharp(icon).stats()).isOpaque).toBe(true);
    });
});

// The address bar of an installed app is gone, so a manifest that opened an invitation would open it for ever.
describe.each(['dropworks', 'fjordfall', 'grumpy-town', 'rallar-table'])('%s saved as an app', (app) => {
    it('opens the start page in a window with the colour of the page', () => {
        const html = readFileSync(join(APPS, app, 'index.html'), 'utf8');
        expect(readManifest(app)).toMatchObject({
            id: '/',
            name: expect.stringMatching(/\S/),
            short_name: expect.stringMatching(/^.{1,12}$/),
            start_url: '/',
            scope: '/',
            display: 'standalone',
            theme_color: html.match(/<meta name="theme-color" content="([^"]+)"/)?.[1],
            background_color: expect.stringMatching(/^#[\da-f]{6}$/)
        });
    });

    it('names opaque icons of the two sizes that a browser asks for, and one that a phone may crop', async () => {
        const { icons } = readManifest(app);
        for (const { src, type, sizes } of icons) {
            const file = join(APPS, app, 'public', src);
            const { format, width, height } = await sharp(file).metadata();
            expect({ type: `image/${format}`, sizes: `${width}x${height}` }).toEqual({ type, sizes });
            expect((await sharp(file).stats()).isOpaque).toBe(true);
        }
        const purposes = icons.flatMap(({ sizes, purpose }) => purpose.split(' ').map((use) => `${use} ${sizes}`));
        expect(purposes).toEqual(expect.arrayContaining(['any 192x192', 'any 512x512', 'maskable 512x512']));
    });
});

interface WebManifest {
    readonly icons: readonly {
        readonly src: string;
        readonly type: string;
        readonly sizes: string;
        readonly purpose: string;
    }[];
}

function readManifest(app: string): WebManifest {
    const file = readLinkedFile(app, 'index.html', 'manifest');
    if (file === undefined) {
        throw new Error(`The page of ${app} names no manifest.`);
    }
    return JSON.parse(readFileSync(file, 'utf8'));
}

/** Finds a root-relative link where Vite does: in the public folder, then beside the page. */
function readLinkedFile(app: string, page: string, relation: string): string | undefined {
    const html = readFileSync(join(APPS, app, page), 'utf8');
    const link = html.match(/<link\b[^>]*>/g)?.find((tag) => tag.includes(`rel="${relation}"`));
    const address = link?.match(/href="\/([^"]+)"/)?.[1];
    return address === undefined
        ? undefined
        : [join(APPS, app, 'public', address), join(APPS, app, address)].find((file) => existsSync(file));
}
