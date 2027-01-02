import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import * as Cards from '../../apps/rallar-cards/public-description.ts';
import * as Party from '../../apps/rallar-party/public-description.ts';
import * as Table from '../../apps/rallar-table/public-description.ts';
import type { PublicApp } from './read-public-apps.ts';

export interface PublicGame {
    readonly gameKey: string;
    readonly title: string;
    readonly description: string;
    readonly app: string;
    readonly action: string | undefined;
    readonly href: string | undefined;
    readonly artwork: string | undefined;
}

interface GameCatalogInput {
    readonly directory: string;
    readonly apps: readonly PublicApp[];
}

export function readPublicGames({ directory, apps }: GameCatalogInput): readonly PublicGame[] {
    mkdirSync(directory, { recursive: true });
    const games: PublicGame[] = [];
    // Preserve game order independently of the deployment matrix.
    for (const key of ['rallar-table', 'relic-hunters-v1', 'ar-eye-hunter-v1']) {
        const app = apps.find((entry) => entry.key === key);
        if (!app) {
            continue;
        }
        const { href } = app;
        if (app.key === 'rallar-table') {
            const checkers = Table.publicDescription;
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
        else {
            games.push({
                gameKey: app.key,
                title: app.name,
                description: app.description,
                app: app.name,
                action: 'Open ' + app.name,
                href,
                artwork: app.image
                    ? publishArtwork(directory, app.key, app.image)
                    : undefined
            });
        }
    }
    games.push(publishUnlinkedGame(directory, 'rallar-cards', Cards));
    games.push(publishUnlinkedGame(directory, 'rallar-party', Party));
    games.push(
        publishUnlinkedGame(directory, 'rallar-party', {
            publicDescription: Party.beaconDescription,
            publicArtwork: Party.beaconArtwork
        })
    );
    return games;
}

function publishUnlinkedGame(
    directory: string,
    key: 'rallar-cards' | 'rallar-party',
    { publicDescription: game, publicArtwork }: {
        publicDescription:
            | typeof Cards.publicDescription
            | typeof Party.publicDescription
            | typeof Party.beaconDescription;
        publicArtwork: string;
    }
): PublicGame {
    return {
        gameKey: key + '/' + game.id,
        title: game.name,
        description: 'Maximum ' + game.capacity + ' players · ' + game.objective,
        app: key === 'rallar-cards' ? 'Rallar Cards' : 'Rallar Party',
        action: undefined,
        href: undefined,
        artwork: publishArtwork(directory, key, publicArtwork)
    };
}

function publishArtwork(directory: string, key: string, image: string): string | undefined {
    if (image !== Party.beaconArtwork && !/^\/[a-z0-9-]+\.(png|webp)$/.test(image)) {
        return;
    }
    const source = new URL('../../apps/' + key + '/public' + image, import.meta.url);
    if (!existsSync(source)) {
        return;
    }
    copyFileSync(source, join(directory, image));
    return image;
}
