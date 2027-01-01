import { hostedGames } from '../../api-v1/src/game/hosted-games.ts';
import { serveTemporaryGame } from '../../api-v1/src/game/serve-temporary-game.ts';
import { createTemporaryGameEnvironment } from '../../api-v1/src/game/temporary-game-environment.ts';
import { eightsGame } from '../../rallar-cards/server/eights-game.ts';
import { heartsGame } from '../../rallar-cards/server/hearts-game.ts';
import { beaconGame } from '../../rallar-party/server/beacon-game.ts';
import { sketchGame } from '../../rallar-party/server/sketch-game.ts';
import { triviaGame } from '../../rallar-party/server/trivia-game.ts';
import { checkersCourt } from '../../rallar-table/server/checkers-court.ts';
import { nightEventPolicy } from '../night-event-policy.ts';

const origins = {
    night: 'http://127.0.0.1:5481',
    table: 'http://127.0.0.1:5281',
    cards: 'http://127.0.0.1:5381',
    party: 'http://127.0.0.1:5581'
};

export async function serveNight(hearts: typeof heartsGame) {
    const environment = createTemporaryGameEnvironment({
        origin: origins.cards,
        port: 18381,
        rooms: hostedGames.flatMap(({ binding, room }) =>
            room ? [{ binding, capacity: room.defaultCapacity, spectatorCapacity: room.spectatorCapacity }] : []
        ),
        eventBindings: [checkersCourt.binding]
    });
    Object.assign(process.env, environment, {
        CORS_ORIGINS: Object.values(origins).join(','),
        RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
            'rallar-game-night': nightEventPolicy(origins)
        })
    });
    return serveTemporaryGame(checkersCourt, hearts, eightsGame, triviaGame, sketchGame, beaconGame);
}

if (import.meta.main) {
    await serveNight(heartsGame);
}
