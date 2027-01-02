import { hostedGames, hostedRooms } from '../../api-v1/src/game/hosted-games.ts';
import { createTemporaryGameEnvironment } from '../../api-v1/src/game/temporary-game-environment.ts';
import { nightEventPolicy } from '../night-event-policy.ts';

const origins = {
    night: 'http://127.0.0.1:5481',
    table: 'http://127.0.0.1:5281',
    cards: 'http://127.0.0.1:5381',
    party: 'http://127.0.0.1:5581'
};

// A test that restarts this API sets its own storage and credential secret, and those win.
Object.assign(process.env, {
    ...createTemporaryGameEnvironment({
        origin: origins.cards,
        port: 18381,
        bindings: hostedGames.map(({ binding }) => binding),
        roomPoliciesByApplication: hostedRooms
    }),
    CORS_ORIGINS: Object.values(origins).join(','),
    RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
        'rallar-game-night': nightEventPolicy(origins)
    }),
    ...process.env
});
await import('../../rallar-party/server/api.ts');
