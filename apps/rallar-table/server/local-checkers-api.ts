import { createTemporaryGameEnvironment, serveTemporaryGame } from '../../api-v1/src/game/serve-temporary-game.ts';
import { checkersCourt } from './checkers-court.ts';
import { checkersEventPolicy } from './checkers-event-policy.ts';

const origin = 'http://127.0.0.1:5281';
const host = 'http://127.0.0.1:5481';
const { binding } = checkersCourt;

Object.assign(process.env, createTemporaryGameEnvironment({ binding, origin, port: 18481, capacity: 2 }), {
    CORS_ORIGINS: [host, origin].join(','),
    RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: '{}',
    RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
        'rallar-game-night': checkersEventPolicy(origin, host)
    })
});
await serveTemporaryGame(checkersCourt);
