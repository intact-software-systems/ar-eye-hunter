import { availableGuestSnapshot } from '@shared-server/http/available-guest-snapshot.ts';
import type { StateEventRetention } from '@shared-server/rallar-system/state-events/retention/state-event-retention.ts';
import type { Hono } from 'hono';

import { type AppInboxEnqueueInput } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type { ClientStateWritten } from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import type {
    AuthenticatedGroupMutationEnqueue
} from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-contracts.ts';
import type {
    GroupStateInboxDurableResult
} from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-result.ts';
import { hydrateStateSyncSnapshotCaches } from '@shared-server/rallar-system/state-sync/state-sync-cache-hydration.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { findGroupStateSnapshotByRef } from '@shared/repository/group-state-snapshots-repository.ts';
import type { Either } from '@shared/resilience/Either.ts';

import type { ApiV1Runtime } from '../../composition/api-v1-runtime.ts';
import type { ApiV1GroupAdmissionConfiguration } from '../../configuration/api-v1-configuration.ts';
import type {
    GroupStateRouteAuthSession,
    GroupStateRouteDependencies
} from '../../group-state/group-state-route-contracts.ts';
import * as groupStateRoutes from '../../group-state/register-group-state-routes.ts';
import { createGroupAdmissionQuota } from '../../services/group-admission-rate-limit.ts';
import { toApiMutationRouteFailure } from '../api-mutation-route-failure.ts';
import * as clientStateRoutes from '../client-state-routes.ts';

export interface ApiV1StateSnapshotRouteRuntime {
    readonly authSessionRepository: object;
    readonly topologyServices: Readonly<{
        rttRepository: Pick<ApiV1Runtime['topologyServices']['rttRepository'], 'listMeasurementEntriesForEndpoints'>;
    }>;
    readonly appClientInboxService: Pick<
        ApiV1Runtime['appClientInboxService'],
        'writeAuthenticatedEntryUntilCompletion'
    >;
    readonly groupStateInboxService: Pick<
        ApiV1Runtime['groupStateInboxService'],
        | 'writeAuthenticatedGroupEntryUntilCompletion'
        | 'writeGuestBookingUntilCompletion'
        | 'writeTemporaryGroupCreationUntilCompletion'
        | 'writeGuestAdmissionUntilCompletion'
        | 'writeQuickJoinUntilCompletion'
        | 'writeGroupMoveUntilCompletion'
    >;
    readonly clientStateService: Pick<
        ApiV1Runtime['clientStateService'],
        | 'listEventPage'
        | 'listEvents'
        | 'listRecentEvents'
        | 'listSnapshots'
        | 'readCurrentSnapshot'
        | 'readPresenceSnapshot'
        | 'readSnapshot'
    >;
    readonly groupStateService:
        & Pick<
            ApiV1Runtime['groupStateService'],
            | 'listEventPage'
            | 'listEvents'
            | 'listRecentEvents'
            | 'listSnapshots'
            | 'listSnapshotsForPrincipal'
            | 'readCurrentSnapshot'
            | 'readGroupSessionTopicSubscriptions'
            | 'readSnapshot'
        >
        & Readonly<{
            move: Pick<ApiV1Runtime['groupStateService']['move'], 'listForPrincipal'>;
            sessionDirectory: Pick<ApiV1Runtime['groupStateService']['sessionDirectory'], 'read' | 'listForPrincipal'>;
        }>;
    readonly clientRestSnapshotReadSelector: Pick<ApiV1Runtime['clientRestSnapshotReadSelector'], 'read'>;
    readonly groupRestSnapshotReadSelector: Pick<ApiV1Runtime['groupRestSnapshotReadSelector'], 'read'>;
}

export interface ApiV1StateSnapshotAuthRequest {
    readonly header: (name: string) => string | undefined;
}

export interface ApiV1StateSnapshotRouteOperations<Runtime extends ApiV1StateSnapshotRouteRuntime> {
    readonly createGuestEvent: GroupStateRouteDependencies['createGuestEvent'];
    readonly isTemporaryGroupAvailable: GroupStateRouteDependencies['isTemporaryGroupAvailable'];
    readonly readLobbyOccupancy: GroupStateRouteDependencies['readLobbyOccupancy'];
    readonly findGroupCheckpointEntry: GroupStateRouteDependencies['findGroupCheckpointEntry'];
    readonly requireApiAuthSession: (
        request: ApiV1StateSnapshotAuthRequest,
        repository: Runtime['authSessionRepository']
    ) => Promise<IssuedAuthSession>;
}

export interface ApiV1StateSnapshotRoutePolicy {
    readonly guestTransferWindowMsByApplication: GroupStateRouteDependencies['guestTransferWindowMsByApplication'];
    readonly guestBookingByApplication: GroupStateRouteDependencies['guestBookingByApplication'];
    readonly guestEventPolicies: GroupStateRouteDependencies['guestEventPolicies'];
    readonly temporaryRoomPolicies: GroupStateRouteDependencies['temporaryRoomPolicies'];
    readonly groupAdmission: ApiV1GroupAdmissionConfiguration;
    readonly strictReadAuthorization: boolean;
    readonly groupDefaultMaxMembers: number | null;
    readonly stateEventRetention: StateEventRetention.Limits;
    readonly nowEpochMs: () => number;
}

export function createStateSnapshotReadRouteRegistrars<Runtime extends ApiV1StateSnapshotRouteRuntime>(
    runtime: Runtime,
    operations: ApiV1StateSnapshotRouteOperations<Runtime>,
    policy: ApiV1StateSnapshotRoutePolicy
) {
    const groupAdmissionQuota = createGroupAdmissionQuota(policy.groupAdmission);
    return {
        groupAdmissionQuota,
        client: createClientRouteRegistrar(runtime, operations, policy),
        group: (app: Hono) =>
            groupStateRoutes.registerGroupStateRoutes(app, {
                groupStateService: runtime.groupStateService,
                isTemporaryGroupAvailable: operations.isTemporaryGroupAvailable,
                readLobbyOccupancy: operations.readLobbyOccupancy,
                findGroupCheckpointEntry: operations.findGroupCheckpointEntry,
                sessionDirectory: runtime.groupStateService.sessionDirectory,
                rtcRttRepository: runtime.topologyServices.rttRepository,
                strictReadAuthorization: policy.strictReadAuthorization,
                groupDefaultMaxMembers: policy.groupDefaultMaxMembers,
                nowEpochMs: policy.nowEpochMs,
                stateEventRetention: policy.stateEventRetention,
                requireApiAuthSession: (request) =>
                    operations.requireApiAuthSession(request, runtime.authSessionRepository),
                groupAdmissionQuota,
                writeGroupMove: (input, authority) =>
                    runtime.groupStateInboxService.writeGroupMoveUntilCompletion(input, authority),
                listGroupMoves: (scope, principalId) =>
                    runtime.groupStateService.move.listForPrincipal(scope, principalId),
                guestTransferWindowMsByApplication: policy.guestTransferWindowMsByApplication,
                guestBookingByApplication: policy.guestBookingByApplication,
                guestEventPolicies: policy.guestEventPolicies,
                createGuestEvent: operations.createGuestEvent,
                temporaryRoomPolicies: policy.temporaryRoomPolicies,
                writeGuestBooking: (input) => runtime.groupStateInboxService.writeGuestBookingUntilCompletion(input),
                writeTemporaryRoomCreation: (input) =>
                    runtime.groupStateInboxService.writeTemporaryGroupCreationUntilCompletion(input),
                writeGuestAdmission: (input) =>
                    runtime.groupStateInboxService.writeGuestAdmissionUntilCompletion(input),
                writeQuickJoin: (input, authority) =>
                    runtime.groupStateInboxService.writeQuickJoinUntilCompletion(input, authority),
                writeGroupAppInbox: (authority, enqueue) => writeGroupAppInbox(runtime, authority, enqueue),
                hydrateStateSyncSnapshotCaches,
                findStateSyncGroupSnapshot: (ref) => findGroupStateSnapshotByRef(ref),
                readGroupSnapshot: (ref, options) => runtime.groupRestSnapshotReadSelector.read(ref, options)
            }),
        graphGroupStateService: {
            readCurrentSnapshot: (ref: GroupRef) => runtime.groupStateService.readCurrentSnapshot(ref)
        }
    };
}

function createClientRouteRegistrar<Runtime extends ApiV1StateSnapshotRouteRuntime>(
    runtime: Runtime,
    operations: ApiV1StateSnapshotRouteOperations<Runtime>,
    policy: ApiV1StateSnapshotRoutePolicy
) {
    return (app: Hono) =>
        clientStateRoutes.registerClientStateRoutes(app, {
            clientStateService: runtime.clientStateService,
            readGuestRoom: async (ref) =>
                availableGuestSnapshot(
                    await runtime.groupStateService.readCurrentSnapshot(ref),
                    policy.nowEpochMs(),
                    operations.isTemporaryGroupAvailable
                ),
            nowEpochMs: policy.nowEpochMs,
            stateEventRetention: policy.stateEventRetention,
            strictReadAuthorization: policy.strictReadAuthorization,
            requireApiAuthSession: (request) =>
                operations.requireApiAuthSession(request, runtime.authSessionRepository),
            hydrateStateSyncSnapshotCaches,
            writeClientAppInbox: async (
                enqueue: AppInboxEnqueueInput,
                authority: IssuedAuthSession
            ): Promise<Either<AppInboxFailure, ClientStateWritten>> =>
                await runtime.appClientInboxService
                    .writeAuthenticatedEntryUntilCompletion(enqueue, authority),
            readClientSnapshot: (ref, options) => runtime.clientRestSnapshotReadSelector.read(ref, options)
        });
}

async function writeGroupAppInbox(
    runtime: ApiV1StateSnapshotRouteRuntime,
    authority: GroupStateRouteAuthSession,
    enqueue: AuthenticatedGroupMutationEnqueue
): Promise<GroupStateInboxDurableResult> {
    const result = await runtime.groupStateInboxService.writeAuthenticatedGroupEntryUntilCompletion(
        enqueue,
        authority
    );
    return result.fold((error) => {
        throw toApiMutationRouteFailure(error);
    }, (value) => value);
}
