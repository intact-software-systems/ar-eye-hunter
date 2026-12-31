import { createTemporaryGameEnvironment } from '../../api-v1/src/game/serve-temporary-game.ts';
import { publicDescription } from '../public-description.ts';
import { seats } from '../src/card-seats.ts';
import { eightsGame } from './eights-game.ts';
import { heartsGame } from './hearts-game.ts';
import { protocol } from './hearts-match.ts';

const host = 'http://127.0.0.1:5281';
const launch = 'http://127.0.0.1:5381';
const { applicationId, workspaceId, namespace, storeName } = heartsGame.binding;

export const localEnvironment = Object.assign(
    createTemporaryGameEnvironment({
        origin: launch,
        port: 18381,
        rooms: [
            { binding: heartsGame.binding, capacity: publicDescription.capacity, spectatorCapacity: 1 },
            { binding: eightsGame.binding, capacity: seats.length, spectatorCapacity: 1 }
        ]
    }),
    {
        CORS_ORIGINS: [host, launch].join(','),
        RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
            'rallar-table': {
                workspaceId: 'default',
                courtActivities: ['checkers', 'hex', publicDescription.id],
                maximumCourts: 2,
                defaultCapacity: 6,
                maximumCapacity: 6,
                courtDestinations: [{
                    activity: publicDescription.id,
                    destination: { applicationId, workspaceId },
                    launchUrl: launch + '/',
                    returnUrl: host + '/',
                    protocol,
                    authority: applicationId,
                    namespace,
                    storeName,
                    capacity: publicDescription.capacity
                }]
            }
        })
    }
);
