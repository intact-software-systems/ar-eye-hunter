import defaults from '../../api-v1/resources/configuration/defaults-config.json' with { type: 'json' };
import { createTemporaryGameEnvironment } from '../../api-v1/src/game/temporary-game-environment.ts';
import { courtGames, gameNightCapacity } from '../../rallar-table/src/game-night/table-layout.ts';
import { publicDescription } from '../public-description.ts';
import { seats } from '../src/card-seats.ts';
import { eightsGame } from './eights-game.ts';
import { heartsGame } from './hearts-game.ts';
import { protocol } from './hearts-match.ts';

const launch = 'http://127.0.0.1:5381';
const { applicationId, workspaceId, namespace, storeName } = heartsGame.binding;

export function localEnvironment(table?: { readonly origin: string; readonly port: number; }) {
    const host = table?.origin ?? 'http://127.0.0.1:5281';
    return Object.assign(
        createTemporaryGameEnvironment({
            origin: table?.origin ?? launch,
            port: table?.port ?? 18381,
            existingRoomPolicies: table && defaults.group.temporaryRoomPoliciesByApplication,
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
                    courtActivities: [...courtGames, publicDescription.id],
                    maximumCourts: 2,
                    defaultCapacity: gameNightCapacity,
                    maximumCapacity: gameNightCapacity,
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
}
