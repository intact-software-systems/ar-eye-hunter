import { createTemporaryGameEnvironment, serveTemporaryGame } from '../../api-v1/src/game/serve-temporary-game.ts';
import { heartsGame } from './hearts-game.ts';

const host = 'http://127.0.0.1:5281';
const launch = 'http://127.0.0.1:5381';
const { applicationId, workspaceId, namespace, storeName } = heartsGame.binding;

Object.assign(
    process.env,
    createTemporaryGameEnvironment({
        binding: heartsGame.binding,
        origin: launch,
        port: 18381,
        capacity: 4,
        spectatorCapacity: 1
    }),
    {
        CORS_ORIGINS: [host, launch].join(','),
        RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
            'rallar-table': {
                workspaceId: 'default',
                courtActivities: ['checkers', 'hex', 'hearts'],
                maximumCourts: 2,
                defaultCapacity: 6,
                maximumCapacity: 6,
                courtDestinations: [{
                    activity: 'hearts',
                    destination: { applicationId, workspaceId },
                    launchUrl: launch + '/',
                    returnUrl: host + '/',
                    protocol: 'hearts.v1',
                    authority: applicationId,
                    namespace,
                    storeName,
                    capacity: 4
                }]
            }
        })
    }
);
await serveTemporaryGame(heartsGame);
