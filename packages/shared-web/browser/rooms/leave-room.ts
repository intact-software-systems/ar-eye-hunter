import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { toRallarWorkflowPolicies, type RallarOperationOptions } from '@shared-web/browser/rallar-operation-options.ts';
import type { RallarStateSnapshotAcceptanceInput } from '@shared-web/browser/state-cache/rallar-state-store.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { toGroupRefFromScope, toStateScope } from '@shared/api/api-type-utils.ts';

import { drainRoomRelay, isRoomRelay } from './drain-room-relay.ts';
import type { RallarRoomLayoutSlotsPort } from './formation/room-layout-slots.ts';
import type { RallarLeaveRoomOptions } from './rallar-room-contracts.ts';
import type { GroupRef, GroupSnapshot, StateScope } from './room-group-state-translation.ts';
import {
    leaveStateGroup,
    type LeaveStateGroupInput,
    type StateGroupWorkflowValue
} from './room-group-state-workflows.ts';
import { captureRoomSession, type RoomSessionFence } from './room-session-fence.ts';
import type { RallarRoomStateStorePort } from './room-state-store.ts';

export interface LeaveRoomInput {
    readonly input?: string | RallarLeaveRoomOptions;
    readonly sessionFence?: RoomSessionFence;
    readonly stateStore: Pick<
        RallarRoomStateStorePort,
        'findGroupSnapshot' | 'resolveCurrentRoomRef' | 'clearCurrentRoomIfMatches' | 'onCacheChange'
    >;
    readonly roomLayoutSlots: Pick<RallarRoomLayoutSlotsPort, 'readAccepted'>;
    readonly connect: (options?: RallarOperationOptions) => Promise<ApiMiddleware>;
    readonly requireSession: () => AuthSession;
    readonly resolveOperationOptions: <T extends RallarOperationOptions>(
        options: T
    ) => T & RallarOperationOptions;
    readonly resolveOperationScope: (scope?: StateScope) => StateScope | undefined;
    readonly resolveDefaultRoomRef: () => GroupRef | undefined;
    readonly runAuthAwareOperation: <T>(operation: () => Promise<T>) => Promise<T>;
    readonly acceptSnapshots: (input: RallarStateSnapshotAcceptanceInput) => Promise<void>;
}

export async function leaveRoom(input: LeaveRoomInput): Promise<GroupSnapshot | undefined> {
    return await input.runAuthAwareOperation(() => leaveAuthenticatedRoom(input));
}

async function leaveAuthenticatedRoom(input: LeaveRoomInput): Promise<GroupSnapshot | undefined> {
    const leaveOptions = typeof input.input === 'string' ? { roomId: input.input } : (input.input ?? {});
    const operationOptions = input.resolveOperationOptions(leaveOptions);
    const sessionFence = input.sessionFence ?? captureRoomSession(input.requireSession, operationOptions.signal);
    sessionFence.assertCurrent();
    const context = await input.connect(operationOptions);
    sessionFence.assertCurrent();
    const session = sessionFence.session;
    const { roomRef, roomId, scope } = resolveLeaveTarget(input, leaveOptions);
    if (!roomId) {
        return undefined;
    }
    const leave: LeaveStateGroupInput = {
        groupId: roomId,
        principalId: session.clientId,
        sessionId: session.sessionId,
        generationId:
            input.stateStore.findGroupSnapshot(roomRef ?? roomId)?.activeSessions.find((presence) =>
                presence.sessionId === session.sessionId
            )?.generationId ?? context.middleware.heartbeat.generationId,
        scope,
        authSession: session,
        assertCurrent: sessionFence.assertCurrent,
        policies: toRallarWorkflowPolicies<StateGroupWorkflowValue>(operationOptions)
    };
    if (roomRef !== undefined && isRoomRelay(input.roomLayoutSlots.readAccepted(roomRef), roomRef)) {
        await drainRoomRelay({
            leave,
            roomRef,
            stateStore: input.stateStore,
            replacedLayoutOverlapMs: context.middleware.webRtcOverlayMulticastManager.replacedLayoutOverlapMs,
            signal: operationOptions.signal
        });
    }
    const snapshot = await leaveStateGroup(leave);
    sessionFence.assertCurrent();
    input.stateStore.clearCurrentRoomIfMatches(roomRef ?? roomId, leaveOptions.clearCurrent ?? true);
    await input.acceptSnapshots({
        context,
        clients: [],
        groups: snapshot ? [snapshot] : [],
        scope,
        assertCurrent: sessionFence.assertCurrent
    });
    sessionFence.assertCurrent();
    return snapshot;
}

interface LeaveTarget {
    readonly roomRef: GroupRef | undefined;
    readonly roomId: string | undefined;
    readonly scope: StateScope | undefined;
}

function resolveLeaveTarget(input: LeaveRoomInput, leaveOptions: RallarLeaveRoomOptions): LeaveTarget {
    const explicitScope = input.resolveOperationScope(leaveOptions.scope);
    const roomRef = leaveOptions.roomRef ??
        (leaveOptions.roomId
            ? (toGroupRefFromScope(leaveOptions.roomId, explicitScope) ??
                input.stateStore.findGroupSnapshot(leaveOptions.roomId)?.group)
            : (input.resolveDefaultRoomRef() ?? input.stateStore.resolveCurrentRoomRef()));
    return {
        roomRef,
        roomId: leaveOptions.roomId ?? roomRef?.groupId,
        scope: leaveOptions.scope ?? (roomRef ? toStateScope(roomRef) : explicitScope)
    };
}
