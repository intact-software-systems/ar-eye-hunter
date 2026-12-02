import { waitForSettledRead } from '@shared-web/browser/connection/wait-for-settled-read.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { toRallarWorkflowPolicies, type RallarOperationOptions } from '@shared-web/browser/rallar-operation-options.ts';
import type { RallarStateSnapshotAcceptanceInput } from '@shared-web/browser/state-cache/rallar-state-store.ts';
import type { AuthSession, OverlayInfo } from '@shared/api/api-config.ts';
import { toGroupRefFromScope, toStateScope } from '@shared/api/api-type-utils.ts';
import { isGroupSessionDraining } from '@shared/api/group-client-views.ts';
import { resolveGroupLayoutRole, type GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import { computeReplacedLayoutForwardingMs } from '@shared/multicast/room-authority/resolve-rtc-room-routing-edges.ts';
import { isRoomLayoutOverlay } from '@shared/repository/is-accepted-room-layout-overlay.ts';
import { sleepWithAbortReason } from '@shared/resilience/timing/sleep-with-abort-reason.ts';

import type { RallarRoomLayoutSlotsPort } from './formation/room-layout-slots.ts';
import type { RallarLeaveRoomOptions } from './rallar-room-contracts.ts';
import type { GroupRef, GroupSnapshot, StateScope } from './room-group-state-translation.ts';
import {
    drainStateGroupPresence,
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

/**
 * How long a draining relay waits for its room to promote a layout past the one it holds before it leaves anyway. The
 * drain's re-plan is due at once, floored at the planned layout's 1,000 ms age, then planned, promoted through AppInbox
 * and delivered in the room snapshot: #995 measured a leave's whole re-plan at 0.8 to 1.6 s with a 500 ms debounce in
 * it. Five seconds gives the planner and the promotion several times that under load and bounds the leave when the
 * promotion never comes.
 */
export const RELAY_DRAIN_PROMOTION_CAP_MS = 5_000;

interface DrainRoomRelayInput {
    readonly leave: LeaveStateGroupInput;
    readonly roomRef: GroupRef;
    readonly stateStore: LeaveRoomInput['stateStore'];
    readonly replacedLayoutOverlapMs: number;
    readonly signal: AbortSignal | undefined;
}

/** A session relays when its accepted room layout gives it two or more neighbours; only a relay drains before it leaves. */
function isRoomRelay(accepted: OverlayInfo | undefined, roomRef: GroupRef): boolean {
    return isRoomLayoutOverlay(accepted, roomRef) && accepted.nextHopSessionIds.length >= 2;
}

/**
 * Drains a relay before it leaves (O1): the room re-plans without it while it still relays, and once its snapshot names
 * a later accepted layout it keeps relaying for the forwarding half of the overlap. A drain answered without marking the
 * session, or refused, a promotion that does not come within the cap, and an abort each end the drain at once.
 */
async function drainRoomRelay(input: DrainRoomRelayInput): Promise<void> {
    const drained = await drainStateGroupPresence(input.leave);
    if (drained === undefined || !isGroupSessionDraining(drained, input.leave.sessionId)) {
        return;
    }
    const readAccepted = (): GroupLayoutIdentity | null =>
        input.stateStore.findGroupSnapshot(input.roomRef)?.group.acceptedLayoutIdentity ?? null;
    const held = readAccepted() ?? drained.group.acceptedLayoutIdentity;
    const promoted = await waitForSettledRead({
        readResult: readAccepted,
        isSettled: (accepted) => isLaterLayoutIdentity(accepted, held),
        subscribe: (listener) => input.stateStore.onCacheChange(listener),
        signal: input.signal,
        timeoutMs: RELAY_DRAIN_PROMOTION_CAP_MS,
        toTimedOut: () => null,
        toAborted: () => null
    });
    if (!isLaterLayoutIdentity(promoted, held)) {
        return;
    }
    const forwardingMs = computeReplacedLayoutForwardingMs(input.replacedLayoutOverlapMs);
    await sleepWithAbortReason(forwardingMs, input.signal, () => 'aborted').catch(() => undefined);
}

function isLaterLayoutIdentity(candidate: GroupLayoutIdentity | null, held: GroupLayoutIdentity | null): boolean {
    return candidate !== null &&
        (held === null || resolveGroupLayoutRole({ publication: candidate, accepted: held }) === 'planned');
}
