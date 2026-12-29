import {
    createTemporaryGameEnvironment,
    serveTemporaryGame
} from '../../../apps/api-v1/src/game/serve-temporary-game.ts';
import { protocol } from '../../../apps/rallar-cards/server/hearts-match.ts';
import { thresholdGame } from '../../../apps/rallar-cards/server/threshold-game.ts';
import * as Table from '../../../apps/rallar-table/server/checkers-court.ts';

const host = 'http://127.0.0.1:5481';
const table = 'http://127.0.0.1:5281';
const cards = 'http://127.0.0.1:5381';
const { checkersCourt } = Table;
const games = [
    { binding: checkersCourt.binding, launchUrl: table + '/checkers-court', protocol: Table.protocol, capacity: 2 },
    { binding: thresholdGame.binding, launchUrl: cards + '/', protocol, capacity: 4 }
];
const courtDestinations = games.map(({ binding, ...game }) => {
    const { applicationId, workspaceId, namespace, storeName } = binding;
    return {
        ...game,
        activity: storeName,
        destination: { applicationId, workspaceId },
        returnUrl: host + '/',
        authority: applicationId,
        namespace,
        storeName
    };
});

Object.assign(
    process.env,
    createTemporaryGameEnvironment({
        binding: thresholdGame.binding,
        origin: cards,
        port: 18381,
        capacity: 4,
        spectatorCapacity: 1
    }),
    {
        CORS_ORIGINS: [host, table, cards].join(','),
        RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: JSON.stringify(games.map(({ binding }) => binding)),
        RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
            'rallar-game-night': {
                workspaceId: 'default',
                courtActivities: courtDestinations.map(({ activity }) => activity),
                maximumCourts: 2,
                defaultCapacity: 6,
                maximumCapacity: 6,
                courtDestinations
            }
        })
    }
);
await serveTemporaryGame(checkersCourt, thresholdGame);
