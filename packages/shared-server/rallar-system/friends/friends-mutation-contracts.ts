import type { FriendsMutationResult, FriendsRequest } from '@shared/api/friends/friends-request.ts';
import type { RuntimeStateGuardedBatchWrite } from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateObservations } from '../../runtime-state/observation/runtime-state-observation.ts';
import type { AppOutboxInsert } from '../app-outbox/app-outbox-insert.ts';
import type { GroupStateAuthoritativeSnapshot } from '../group-state/persistence/group-state-persistence-contracts.ts';

import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry } from '../../runtime-state/runtime-state-repository.ts';
import type { PersistedAuthSession } from '../auth/persistence/persisted-auth-session.ts';
import type { FriendsProfile } from './friends-profile.ts';

export interface FriendsCommand {
    readonly principalId: string;
    readonly sessionId: string;
    readonly sessionIssuedAtEpochMs: number;
    readonly sessionExpiresAtEpochMs: number;
    readonly requestId: string;
    readonly request: FriendsRequest;
    readonly capturedAtEpochMs: number | null;
}

export interface FriendsConfig {
    readonly maxContacts: number;
    readonly maxInvitations: number;
    readonly invitationLifetimeMs: number;
}

export interface FriendsMutationConfig extends FriendsConfig {
    readonly partyOffersEnabled: boolean;
}

export interface FriendsProfileRead {
    readonly entry: RuntimeStateEntry | null;
    readonly profile: FriendsProfile;
}

export interface FriendsMutationRead {
    readonly serviceId: string;
    readonly traceId: string;
    readonly finishedRetentionMs: number;
    readonly peers: readonly FriendsProfileRead[];
    readonly input: FriendsCommand;
    readonly actor: FriendsProfileRead;
    readonly target: FriendsProfileRead | null;
    readonly session: RuntimeStateEntryValue<PersistedAuthSession> | null;
    readonly targetAvailable: boolean;
    readonly destination: GroupStateAuthoritativeSnapshot | null;
    readonly nowEpochMs: number;
    readonly config: FriendsMutationConfig;
}

export interface FriendsMutationComputed {
    readonly read: FriendsMutationRead;
    readonly profiles: readonly FriendsProfile[];
    readonly storage: RuntimeStateGuardedBatchWrite | null;
    readonly observations: RuntimeStateObservations;
    readonly outbox: readonly AppOutboxInsert[];
    readonly result: FriendsMutationResult;
}
