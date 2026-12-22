import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import {
    toRallarOperationOptions,
    toRallarWorkflowPolicies,
    type RallarOperationOptions
} from '@shared-web/browser/rallar-operation-options.ts';
import type { RallarStateSnapshotAcceptanceInput } from '@shared-web/browser/state-cache/rallar-state-store.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef, toStateScope } from '@shared/api/api-type-utils.ts';
import type { GroupPresencePublicationKey } from '@shared/api/group-types.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { readGroupPresenceCreationEpochMs } from '../session/group-presence-policy.ts';

import { adoptJoinedRoom } from './adopt-joined-room.ts';
import type { LeaveRoomInput, RoomLeaveEnd } from './leave-room.ts';
import type { RallarCreateRoomInput, RallarRoomSwitchPartialFailureError } from './rallar-room-contracts.ts';
import { requireOwnWsConnectionGenerationId } from './require-own-ws-connection-generation-id.ts';
import type { GroupRef, GroupSnapshot, StateScope } from './room-group-state-translation.ts';
import {
    createAndJoinStateGroup,
    createRoomJoinPartialFailureError,
    type StateGroupWorkflowValue
} from './room-group-state-workflows.ts';
import { readConfirmedRoomArrival } from './room-presence.ts';
import { captureRoomSession, type RoomSessionFence } from './room-session-fence.ts';
import type { RallarRoomStateStorePort } from './room-state-store.ts';

export interface CreateAndJoinRoomInput {
    readonly newGroupId: () => string;
    readonly room: string | RallarCreateRoomInput;
    readonly sessionFence?: RoomSessionFence;
    readonly stateStore: RallarRoomStateStorePort;
    readonly connect: (options?: RallarOperationOptions) => Promise<ApiMiddleware>;
    readonly requireSession: () => AuthSession;
    readonly readPublicationKey: () => Promise<GroupPresencePublicationKey | null>;
    readonly resolveOperationOptions: <T extends RallarOperationOptions>(
        options: T
    ) => T & RallarOperationOptions;
    readonly resolveOperationScope: (scope?: StateScope) => StateScope | undefined;
    readonly runAuthAwareOperation: <T>(operation: () => Promise<T>) => Promise<T>;
    readonly acceptSnapshots: (input: RallarStateSnapshotAcceptanceInput) => Promise<void>;
}

export async function createAndJoinRoom(input: CreateAndJoinRoomInput): Promise<GroupSnapshot> {
    return await input.runAuthAwareOperation(() => createAuthenticatedRoom(input));
}

async function createAuthenticatedRoom(input: CreateAndJoinRoomInput): Promise<GroupSnapshot> {
    const createInput = typeof input.room === 'string' ? { displayName: input.room } : input.room;
    const operationOptions = input.resolveOperationOptions(createInput);
    const fence = input.sessionFence ?? captureRoomSession(input.requireSession, operationOptions.signal);
    fence.assertCurrent();
    const context = await input.connect(operationOptions);
    fence.assertCurrent(context);
    const session = fence.session;
    const scope = input.resolveOperationScope(createInput.scope);
    const snapshot = await createAndJoinStateGroup({
        nowMs: () => readGroupPresenceCreationEpochMs(context),
        newGroupId: input.newGroupId,
        displayName: createInput.displayName,
        principalId: session.clientId,
        sessionId: session.sessionId,
        generationId: context.middleware.heartbeat.generationId,
        groupPresence: context.middleware.heartbeat.groupPresence,
        connectionGenerationId: await requireOwnWsConnectionGenerationId(context, operationOptions.signal),
        publicationKey: await input.readPublicationKey(),
        scope,
        policies: toRallarWorkflowPolicies<StateGroupWorkflowValue>(operationOptions),
        requestedGroupId: createInput.groupId,
        options: toCreateOptions(createInput),
        authSession: session,
        assertCurrent: () => fence.assertCurrent(context)
    });
    try {
        return await adoptJoinedRoom({
            dependencies: input,
            context,
            snapshot: await readConfirmedRoomArrival({
                context,
                fence,
                snapshot,
                options: operationOptions,
                generationId: context.middleware.heartbeat.generationId
            }),
            options: operationOptions,
            assertCurrent: fence.assertCurrent
        });
    }
    catch (cause) {
        throw createRoomJoinPartialFailureError(snapshot, toError(cause));
    }
}

export interface CreateAndSwitchRoomInput extends CreateAndJoinRoomInput, Pick<LeaveRoomInput, 'roomLayoutSlots'> {
    readonly leaveRoomToEnd: (input: LeaveRoomInput) => Promise<RoomLeaveEnd>;
    readonly resolveDefaultRoomRef: () => GroupRef | undefined;
}

export async function createAndSwitchRoom(input: CreateAndSwitchRoomInput): Promise<GroupSnapshot> {
    return await input.runAuthAwareOperation(() => createAndSwitchAuthenticatedRoom(input));
}

async function createAndSwitchAuthenticatedRoom(input: CreateAndSwitchRoomInput): Promise<GroupSnapshot> {
    const createInput = typeof input.room === 'string' ? { displayName: input.room } : input.room;
    const previousRoomRef = input.stateStore.resolveCurrentRoomRef();
    const selectedRoomRef = input.stateStore.selectedRoom();
    const leaveOptions = toRallarOperationOptions(input.resolveOperationOptions(createInput));
    const sessionFence = captureRoomSession(input.requireSession, leaveOptions.signal);
    const snapshot = await createAndJoinRoom({ ...input, sessionFence });
    departSwitchedFromRooms(input.stateStore, snapshot, [previousRoomRef, selectedRoomRef]);
    if (previousRoomRef && !isSameGroupRef(previousRoomRef, snapshot.group)) {
        await leaveSwitchedFromRoom({
            operation: 'create-and-switch',
            joinedRoom: snapshot,
            previousRoomRef,
            leave: () =>
                input.leaveRoomToEnd({
                    ...input,
                    sessionFence,
                    input: {
                        ...leaveOptions,
                        roomId: previousRoomRef.groupId,
                        roomRef: previousRoomRef,
                        clearCurrent: false,
                        scope: toStateScope(previousRoomRef)
                    }
                })
        });
    }
    return snapshot;
}

/**
 * A switch ends the page's stay in the room it came from, whether or not the page's presence there was visible and
 * whether or not the leave then succeeds, so a replaced socket never brings the page back to it.
 */
export function departSwitchedFromRooms(
    stateStore: Pick<RallarRoomStateStorePort, 'departRoom'>,
    joinedRoom: GroupSnapshot,
    previousRooms: readonly (GroupRef | undefined)[]
): void {
    for (const room of previousRooms) {
        if (room && !isSameGroupRef(room, joinedRoom.group)) {
            stateStore.departRoom(room);
        }
    }
}

interface LeaveSwitchedFromRoomInput {
    readonly operation: RallarRoomSwitchPartialFailureError['operation'];
    readonly joinedRoom: GroupSnapshot;
    readonly previousRoomRef: GroupRef;
    readonly leave: () => Promise<RoomLeaveEnd>;
}

/**
 * Leaves the room a switch came from, once the switch has joined its new room. A leave that failed is a partial failure
 * naming that room. A leave whose drain an abort ended departed all the same, so the switch rejects with the abort's
 * reason and names no room as not left.
 */
export async function leaveSwitchedFromRoom({ leave, ...room }: LeaveSwitchedFromRoomInput): Promise<void> {
    const end = await leave().catch((error): never => {
        const leaveError = toError(error);
        throw Object.assign(
            new Error(
                `Room switch joined ${room.joinedRoom.group.groupId}, but leaving ${room.previousRoomRef.groupId} failed: ${leaveError.message}`
            ),
            { ...room, name: 'RallarRoomSwitchPartialFailureError' as const, leaveError }
        ) satisfies RallarRoomSwitchPartialFailureError;
    });
    if (end.kind === 'departed-after-abort') {
        throw end.reason;
    }
}

function toCreateOptions(
    input: RallarCreateRoomInput
): Omit<RallarCreateRoomInput, 'displayName' | 'groupId' | 'scope'> | undefined {
    const options = {
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.joinMode === undefined ? {} : { joinMode: input.joinMode }),
        ...(input.directoryListing === undefined ? {} : { directoryListing: input.directoryListing }),
        ...(input.retention === undefined ? {} : { retention: input.retention }),
        ...(input.roomLobby === undefined ? {} : { roomLobby: input.roomLobby }),
        ...(input.maxMembers === undefined ? {} : { maxMembers: input.maxMembers }),
        ...(input.maxSpectators === undefined ? {} : { maxSpectators: input.maxSpectators }),
        ...(input.maxSessionsPerMember === undefined
            ? {}
            : { maxSessionsPerMember: input.maxSessionsPerMember }),
        ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
        ...(input.expiresAtEpochMs === undefined ? {} : { expiresAtEpochMs: input.expiresAtEpochMs }),
        ...(input.purgeAfterEpochMs === undefined
            ? {}
            : { purgeAfterEpochMs: input.purgeAfterEpochMs }),
        ...(input.lifecyclePolicy === undefined ? {} : { lifecyclePolicy: input.lifecyclePolicy })
    };
    return Object.keys(options).length > 0 ? options : undefined;
}
