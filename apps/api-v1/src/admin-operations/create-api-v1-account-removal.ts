import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { AccountPartyDeparture } from '@shared-server/rallar-system/account-removal/account-party-departure.ts';
import { AccountRemovalReader } from '@shared-server/rallar-system/account-removal/account-removal-reader.ts';
import { AccountRemovalService } from '@shared-server/rallar-system/account-removal/account-removal-service.ts';
import { AccountRoomDeparture } from '@shared-server/rallar-system/account-removal/account-room-departure.ts';
import { AccountSearchDeparture } from '@shared-server/rallar-system/account-removal/account-search-departure.ts';
import type { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import type { MatchmakingRepository } from '@shared-server/rallar-system/matchmaking/matchmaking-repository.ts';
import type { MatchmakingService } from '@shared-server/rallar-system/matchmaking/matchmaking-service.ts';
import type { PartyService } from '@shared-server/rallar-system/parties/party-service.ts';
import { PartyRepository } from '@shared-server/rallar-system/parties/persistence/party-repository.ts';
import type { RuntimeStateRepositoryLike } from '@shared-server/runtime-state/runtime-state-repository.ts';

import type { ApiV1Runtime } from '../composition/api-v1-runtime.ts';
import type { ApiV1Configuration } from '../configuration/api-v1-configuration.ts';

export interface ApiV1AccountRemovalInput {
    readonly configuration: ApiV1Configuration;
    readonly runtime: ApiV1Runtime;
    readonly runtimeStateRepository: RuntimeStateRepositoryLike;
    readonly database: PSqlSql;
    readonly authUserRepository: AuthUserRepository;
    readonly matchmakingRepository: MatchmakingRepository;
    readonly matchmakingMutation: Pick<MatchmakingService['mutate'], 'submit'>;
    readonly partyMutation: Pick<PartyService['mutate'], 'submit'>;
    readonly nowEpochMs: () => number;
}

export function createApiV1AccountRemoval(input: ApiV1AccountRemovalInput): AccountRemovalService {
    const { configuration, runtime, runtimeStateRepository, nowEpochMs } = input;
    return new AccountRemovalService({
        appInbox: runtime.appInbox,
        reader: new AccountRemovalReader({
            runtime: runtimeStateRepository,
            database: input.database,
            users: input.authUserRepository,
            sessions: runtime.authSessionRepository,
            nowEpochMs
        }, {
            adminClientIds: configuration.authentication.adminClientIds,
            serviceId: runtime.wsQBoxServerService.name,
            finishedRetentionMs: configuration.appInbox.finishedRetentionMs
        }),
        sessions: runtime.authSessionRepository,
        rooms: new AccountRoomDeparture({
            sessions: runtime.authSessionRepository,
            nowEpochMs,
            runtime: runtimeStateRepository,
            rooms: runtime.groupsRepository,
            inbox: runtime.groupStateInboxService
        }),
        parties: new AccountPartyDeparture({
            runtime: runtimeStateRepository,
            parties: new PartyRepository(runtimeStateRepository, nowEpochMs),
            mutation: input.partyMutation
        }),
        searches: new AccountSearchDeparture({
            runtime: runtimeStateRepository,
            searches: input.matchmakingRepository,
            mutation: input.matchmakingMutation,
            sessions: runtime.authSessionRepository,
            nowEpochMs
        }),
        nowEpochMs
    }, { historyMs: configuration.stateEventRetention.historyMs });
}
