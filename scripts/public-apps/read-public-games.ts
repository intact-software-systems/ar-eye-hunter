import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { publicDescription as checkers } from '../../apps/rallar-table/public-description.ts';
import relicHunters from '../../apps/relic-hunters-v1/public-description.json' with { type: 'json' };
import { readPublicApps } from './read-public-apps.ts';

export interface PublicGame {
    readonly gameKey: string;
    readonly title: string;
    readonly description: string;
    readonly app: string;
    readonly action: string;
    readonly href: string | undefined;
    readonly artwork: string | undefined;
}

export function readPublicGames(directory: string, unavailableApps: string): readonly PublicGame[] {
    const unavailable = unavailableApps.split(',').map((key) => key.trim());
    mkdirSync(directory, { recursive: true });
    const games: PublicGame[] = [];
    for (const app of readPublicApps(['rallar-table', 'relic-hunters-v1', 'ar-eye-hunter-v1'])) {
        const href = unavailable.includes(app.key) ? undefined : app.href;
        if (app.key === 'rallar-table') {
            games.push({
                gameKey: app.key + '/' + checkers.id,
                title: checkers.name,
                description: checkers.objective,
                app: app.name,
                action: 'Open Table',
                href,
                artwork: publishArtwork(directory, app.key, checkers.image)
            });
        }
        else if (app.key === 'relic-hunters-v1' || app.key === 'ar-eye-hunter-v1') {
            games.push({
                gameKey: app.key,
                title: app.name,
                description: app.description,
                app: app.name,
                action: 'Open ' + app.name,
                href,
                artwork: app.key === 'relic-hunters-v1'
                    ? publishArtwork(directory, app.key, relicHunters.image)
                    : undefined
            });
        }
    }
    return games;
}

function publishArtwork(directory: string, key: string, image: string): string | undefined {
    if (!/^\/[a-z0-9-]+\.(png|webp)$/.test(image)) {
        return;
    }
    const source = new URL('../../apps/' + key + '/public' + image, import.meta.url);
    if (!existsSync(source)) {
        return;
    }
    copyFileSync(source, join(directory, image));
    return image;
}
