import { createTemporaryGameEnvironment, serveTemporaryGame } from '../../api-v1/src/game/serve-temporary-game.ts';
import { checkersCourt, protocol } from './checkers-court.ts';

const origin = 'http://127.0.0.1:5281';
const host = 'http://127.0.0.1:5481';
const { binding } = checkersCourt;
const { applicationId, workspaceId, namespace, storeName } = binding;

Object.assign(process.env, createTemporaryGameEnvironment({ binding, origin, port: 18481, capacity: 2 }), {
    CORS_ORIGINS: [host, origin].join(','),
    RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: '{}',
    RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
        'rallar-game-night': {
            workspaceId: 'default',
            courtActivities: [storeName],
            maximumCourts: 1,
            defaultCapacity: 2,
            maximumCapacity: 6,
            courtDestinations: [{
                activity: storeName,
                destination: { applicationId, workspaceId },
                launchUrl: origin + '/checkers-court',
                returnUrl: host + '/',
                protocol,
                authority: applicationId,
                namespace,
                storeName,
                capacity: 2
            }]
        }
    })
});
await serveTemporaryGame(checkersCourt);
