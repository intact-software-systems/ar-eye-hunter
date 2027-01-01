import { publicOrigins } from '../../../scripts/public-apps/public-root.ts';

import type { PlayedGame } from './compute-player-rooms.ts';
import type { PlayTarget } from './machine-run.ts';

export type GameOrigins = Readonly<Record<PlayedGame, string>>;

const PAGE_PORTS: Readonly<Record<PlayedGame, number>> = {
    'grumpy-town': 19591,
    dropworks: 19592,
    'rallar-table': 19593,
    fjordfall: 19594
};

export const LOCAL_ORIGINS = toOrigins((game) => `http://127.0.0.1:${PAGE_PORTS[game]}`);

const LIVE_ORIGINS = toOrigins((game) => publicOrigins(game)[0]);

export function toGameOrigins(target: PlayTarget): GameOrigins {
    return target === 'local' ? LOCAL_ORIGINS : LIVE_ORIGINS;
}

function toOrigins(toOrigin: (game: PlayedGame) => string): GameOrigins {
    return {
        'grumpy-town': toOrigin('grumpy-town'),
        dropworks: toOrigin('dropworks'),
        'rallar-table': toOrigin('rallar-table'),
        fjordfall: toOrigin('fjordfall')
    };
}
