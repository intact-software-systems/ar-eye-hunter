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
        expect(readIconFile(app, page, 'icon')).toBeDefined();
    });

    // A phone rounds the picture itself and paints transparent pixels black.
    it('names an opaque 180 pixel home-screen icon', async () => {
        const icon = readIconFile(app, page, 'apple-touch-icon');
        expect(icon).toBeDefined();
        expect(await sharp(icon).metadata()).toMatchObject({ format: 'png', width: 180, height: 180 });
        expect((await sharp(icon).stats()).isOpaque).toBe(true);
    });
});

/** Finds a root-relative link where Vite does: in the public folder, then beside the page. */
function readIconFile(app: string, page: string, relation: string): string | undefined {
    const html = readFileSync(join(APPS, app, page), 'utf8');
    const link = html.match(/<link\b[^>]*>/g)?.find((tag) => tag.includes(`rel="${relation}"`));
    const address = link?.match(/href="\/([^"]+)"/)?.[1];
    return address === undefined
        ? undefined
        : [join(APPS, app, 'public', address), join(APPS, app, address)].find((file) => existsSync(file));
}
