import {
    createTemporaryGameEnvironment,
    temporaryPlayerRoomPolicy
} from '../../api-v1/src/game/serve-temporary-game.ts';
import { publicDescription } from '../public-description.ts';
import { eightsGame } from './eights-game.ts';
import { heartsGame } from './hearts-game.ts';
import { protocol } from './hearts-match.ts';

const host = 'http://127.0.0.1:5281';
const launch = 'http://127.0.0.1:5381';
const { applicationId, workspaceId, namespace, storeName } = heartsGame.binding;

export const localEnvironment = Object.assign(
    createTemporaryGameEnvironment({
        binding: heartsGame.binding,
        origin: launch,
        port: 18381,
        capacity: publicDescription.capacity,
        spectatorCapacity: 1
    }),
    {
        RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: JSON.stringify([heartsGame.binding, eightsGame.binding]),
        RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
            [applicationId]: temporaryPlayerRoomPolicy({ capacity: publicDescription.capacity, spectatorCapacity: 1 }),
            [eightsGame.binding.applicationId]: temporaryPlayerRoomPolicy({ capacity: 4, spectatorCapacity: 1 })
        }),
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
