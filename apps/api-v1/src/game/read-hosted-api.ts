import type { TemporaryRoomPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import defaults from '../../resources/configuration/defaults-config.json' with { type: 'json' };
import type { ApiV1Configuration } from '../configuration/api-v1-configuration.ts';
import { computeApiReplicaLimitShare } from '../configuration/compute-api-replica-limit-share.ts';
import {
    readApiV1Configuration,
    type ReadApiV1ConfigurationInput
} from '../configuration/read-api-v1-configuration.ts';
import { gameNight, gameOrigins, hostedRooms } from './hosted-games.ts';

export async function readHostedApi(input: ReadApiV1ConfigurationInput): Promise<ApiV1Configuration> {
    if (input.environment.RALLAR_API_CONFIGURATION_PROFILE !== 'prod') {
        return await readApiV1Configuration(input);
    }
    const rooms = { ...defaults.group.temporaryRoomPoliciesByApplication, ...hostedRooms };
    const events = { ...defaults.group.guestEventPoliciesByApplication, 'rallar-game-night': gameNight };
    const configuration = await readApiV1Configuration({
        ...input,
        environment: {
            RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify(rooms),
            RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify(events),
            ...input.environment
        }
    });
    const { group, database, http, stateApi } = configuration;
    if (database.mode !== 'postgres' || database.pubSub !== 'postgres' || !stateApi.strictReadAuthorization) {
        throw new Error('Hosted games require PostgreSQL, PostgreSQL notifications and strict state reads');
    }
    for (const origin of gameOrigins) {
        if (!http.corsOrigins.includes(origin)) {
            throw new Error('Missing game Worker origin for ' + origin);
        }
    }
    for (const [applicationId, room] of Object.entries(hostedRooms)) {
        if (!matchesPolicy(group.temporaryRoomPoliciesByApplication[applicationId], room, http.replicaCount)) {
            throw new Error('Hosted room policy does not match ' + applicationId);
        }
    }
    if (!matchesPolicy(group.guestEventPoliciesByApplication['rallar-game-night'], gameNight, http.replicaCount)) {
        throw new Error('Hosted event policy does not match Game Night');
    }
    return configuration;
}

function matchesPolicy(configured: TemporaryRoomPolicy | undefined, policy: TemporaryRoomPolicy, replicas: number) {
    return jsonEquals(configured, {
        ...policy,
        creationLimit: computeApiReplicaLimitShare(policy.creationLimit, replicas)
    });
}
