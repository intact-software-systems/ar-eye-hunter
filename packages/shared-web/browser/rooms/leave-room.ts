import { waitForSettledRead } from '@shared-web/browser/connection/wait-for-settled-read.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { toRallarWorkflowPolicies, type RallarOperationOptions } from '@shared-web/browser/rallar-operation-options.ts';
import type { RallarStateSnapshotAcceptanceInput } from '@shared-web/browser/state-cache/rallar-state-store.ts';
import { acceptAuthoritativeGroupStateSnapshot } from '@shared-web/browser/state-cache/state-cache-snapshot-adoption.ts';
import type { AuthSession, OverlayInfo } from '@shared/api/api-config.ts';
import { toGroupRefFromScope, toStateScope } from '@shared/api/api-type-utils.ts';
import { isGroupSessionDraining } from '@shared/api/group-client-views.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import { isLayoutRelay } from '@shared/api/overlay-topology.ts';
import { computeReplacedLayoutForwardingMs } from '@shared/multicast/room-authority/resolve-rtc-room-routing-edges.ts';
import {
    isAcceptedRoomLayoutOverlay,
    isRoomLayoutOverlay
} from '@shared/repository/is-accepted-room-layout-overlay.ts';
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
import { captureRoomSession, toRoomSessionFence, type RoomSessionFence } from './room-session-fence.ts';
import type { RallarRoomStateStorePort } from './room-state-store.ts';

export interface LeaveRoomInput {
    readonly input?: string | RallarLeaveRoomOptions;
    readonly sessionFence?: RoomSessionFence;
    readonly stateStore: Pick<
        RallarRoomStateStorePort,
        | 'findGroupSnapshot'
        | 'departureRoom'
        | 'clearCurrentRoomIfMatches'
        | 'departRoom'
        | 'isPresenceEnded'
        | 'onCacheChange'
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
    /** Records that the page asks to leave the room, and tells the app when it is no longer shown for that. */
    readonly withdrawPresence: RallarRoomStateStorePort['withdrawPresence'];
    /** Forgets a room whose server keeps the membership, and tells the app. */
    readonly departKeptRoom: (room: GroupRef, clearCurrent: boolean) => void;
}

/** The page's own leave of a room, which is not a step to another one. */
export interface LeaveRoomForGoodInput extends LeaveRoomInput {
    /** Runs the leave; the guest whose own room it left is signed out before it settles. */
    readonly runRoomLeave: (leave: () => Promise<RoomLeaveEnd>) => Promise<RoomLeaveEnd>;
}

/**
 * How a leave of `room`, or of none, ended: departed, with the snapshot its membership leave answered; or departed
 * after an abort ended the relay's drain, with the abort's reason.
 */
export type RoomLeaveEnd =
    | Readonly<{ kind: 'departed'; room: GroupRef | undefined; snapshot: GroupSnapshot | undefined; }>
    | Readonly<{ kind: 'departed-after-abort'; room: GroupRef | undefined; reason: AbortSignal['reason']; }>;

/** Leaves the room; a leave whose drain an abort ended rejects with the abort's reason once it has departed. */
export async function leaveRoom(input: LeaveRoomForGoodInput): Promise<GroupSnapshot | undefined> {
    const end = await input.runRoomLeave(() => leaveRoomToEnd(input));
    if (end.kind === 'departed-after-abort') {
        throw end.reason;
    }
    return end.snapshot;
}

/** Leaves the room and answers how the leave ended, so a room switch tells an abort that still departed from a failure. */
export async function leaveRoomToEnd(input: LeaveRoomInput): Promise<RoomLeaveEnd> {
    return await input.runAuthAwareOperation(() => leaveAuthenticatedRoom(input));
}

/**
 * A relay drains before it departs (O1). An abort ends the drain, not the leave: the departure is still written, outside
 * the aborted signal and with the operation's own retry and timeout, and the leave ends departed after the abort.
 */
async function leaveAuthenticatedRoom(input: LeaveRoomInput): Promise<RoomLeaveEnd> {
    const leaveOptions = typeof input.input === 'string' ? { roomId: input.input } : (input.input ?? {});
    const operationOptions = input.resolveOperationOptions(leaveOptions);
    const sessionFence = input.sessionFence ?? captureRoomSession(input.requireSession, operationOptions.signal);
    sessionFence.assertCurrent();
    const context = await input.connect(operationOptions);
    sessionFence.assertCurrent();
    const target = resolveLeaveTarget(input, leaveOptions);
    if (!target.roomId) {
        return { kind: 'departed', room: undefined, snapshot: undefined };
    }
    const departure: RoomDeparture = { input, context, target: { ...target, roomId: target.roomId }, leaveOptions };
    const leave = toLeaveStateGroupInput({ departure, fence: sessionFence, operationOptions });
    const drain = await drainRoomRelayBeforeLeave(departure, leave, operationOptions.signal);
    if (drain === 'aborted') {
        await departAfterAbortedDrain(departure, sessionFence, operationOptions);
        return { kind: 'departed-after-abort', room: target.roomRef, reason: operationOptions.signal?.reason };
    }
    return { kind: 'departed', room: target.roomRef, snapshot: await departRoom(departure, leave, sessionFence) };
}

/** The departure an aborted drain still owes: outside the aborted signal, still fenced to the leaving session. */
async function departAfterAbortedDrain(
    departure: RoomDeparture,
    sessionFence: RoomSessionFence,
    operationOptions: RallarOperationOptions
): Promise<void> {
    const fence = toRoomSessionFence({
        session: sessionFence.session,
        requireSession: departure.input.requireSession,
        signal: undefined
    });
    const leave = toLeaveStateGroupInput({
        departure,
        fence,
        operationOptions: { ...operationOptions, signal: undefined }
    });
    await departRoom(departure, leave, fence);
}

interface LeaveTarget {
    readonly roomRef: GroupRef | undefined;
    readonly roomId: string | undefined;
    readonly scope: StateScope | undefined;
}

/** What a leave departs from: the room it resolved and the connection it runs on. */
interface RoomDeparture {
    readonly input: LeaveRoomInput;
    readonly context: ApiMiddleware;
    readonly target: LeaveTarget & Readonly<{ roomId: string; }>;
    readonly leaveOptions: RallarLeaveRoomOptions;
}

interface ToLeaveStateGroupInputInput {
    readonly departure: RoomDeparture;
    readonly fence: RoomSessionFence;
    readonly operationOptions: RallarOperationOptions;
}

function toLeaveStateGroupInput(
    { departure, fence, operationOptions }: ToLeaveStateGroupInputInput
): LeaveStateGroupInput {
    const { input, context, target } = departure;
    const session = fence.session;
    return {
        groupId: target.roomId,
        principalId: session.clientId,
        sessionId: session.sessionId,
        generationId:
            input.stateStore.findGroupSnapshot(target.roomRef ?? target.roomId)?.activeSessions.find((presence) =>
                presence.sessionId === session.sessionId
            )?.generationId ?? context.middleware.heartbeat.generationId,
        scope: target.scope,
        authSession: session,
        assertCurrent: fence.assertCurrent,
        policies: toRallarWorkflowPolicies<StateGroupWorkflowValue>(operationOptions)
    };
}

/** Writes the disconnect and the membership leave, then forgets the room locally. */
async function departRoom(
    departure: RoomDeparture,
    leave: LeaveStateGroupInput,
    fence: RoomSessionFence
): Promise<GroupSnapshot | undefined> {
    const { input, context, target, leaveOptions } = departure;
    const clearCurrent = leaveOptions.clearCurrent ?? true;
    // While the page is still a member: the room takes no frame of it afterwards.
    void context.middleware.rtcRxStreamer.flushConfirmations();
    // Before the request: its answer can be lost, or the membership kept, although the presence ended.
    const withdrawn = target.roomRef && input.withdrawPresence(target.roomRef);
    const snapshot = await leaveStateGroup({
        ...leave,
        onMembershipKept: (disconnected) => {
            if (withdrawn && input.stateStore.isPresenceEnded(withdrawn, disconnected)) {
                input.departKeptRoom(withdrawn.room, clearCurrent);
            }
        }
    });
    fence.assertCurrent();
    input.stateStore.clearCurrentRoomIfMatches(target.roomRef ?? target.roomId, clearCurrent);
    if (snapshot) {
        // The answer shows a departed caller its own row only, which differs from the room held at the same revision.
        await acceptAuthoritativeGroupStateSnapshot(snapshot, toStateScope(snapshot.group), {
            assertCanMutate: fence.assertCurrent
        });
    }
    await input.acceptSnapshots({
        context,
        clients: [],
        groups: snapshot ? [snapshot] : [],
        scope: target.scope,
        assertCurrent: fence.assertCurrent
    });
    fence.assertCurrent();
    return snapshot;
}

function resolveLeaveTarget(input: LeaveRoomInput, leaveOptions: RallarLeaveRoomOptions): LeaveTarget {
    const explicitScope = input.resolveOperationScope(leaveOptions.scope);
    const roomRef = leaveOptions.roomRef ??
        (leaveOptions.roomId
            ? (toGroupRefFromScope(leaveOptions.roomId, explicitScope) ??
                input.stateStore.findGroupSnapshot(leaveOptions.roomId)?.group)
            : (input.resolveDefaultRoomRef() ?? input.stateStore.departureRoom()));
    return {
        roomRef,
        roomId: leaveOptions.roomId ?? roomRef?.groupId,
        scope: leaveOptions.scope ?? (roomRef ? toStateScope(roomRef) : explicitScope)
    };
}

/**
 * How long a draining relay waits, from its drain's answer, for its room to show the drain and then to promote a layout
 * planned after it before it leaves anyway. The drain's re-plan is due at once, floored at the planned layout's 1,000 ms
 * age, then planned, promoted through AppInbox and delivered in the room snapshot: #995 measured a leave's whole re-plan
 * at 0.8 to 1.6 s with a 500 ms debounce in it. Five seconds gives the planner and the promotion several times that
 * under load and bounds the leave when the promotion never comes, as for a drain the server did not mark.
 */
export const RELAY_DRAIN_PROMOTION_CAP_MS = 5_000;

/** How a relay's drain ended: by its own course (drained, refused, or capped), or by an abort. */
type RelayDrainEnd = 'ended' | 'aborted';

interface DrainRoomRelayInput {
    readonly leave: LeaveStateGroupInput;
    readonly roomRef: GroupRef;
    /** The room layout the session holds accepted, through which it relays. */
    readonly held: OverlayInfo;
    readonly stateStore: LeaveRoomInput['stateStore'];
    readonly replacedLayoutOverlapMs: number;
    readonly signal: AbortSignal | undefined;
}

/** Only a relay drains (ruling 8 of 2026-12-02): the shared relay rule over the room layout the session holds. */
async function drainRoomRelayBeforeLeave(
    departure: RoomDeparture,
    leave: LeaveStateGroupInput,
    signal: AbortSignal | undefined
): Promise<RelayDrainEnd> {
    const { input, context, target } = departure;
    const roomRef = target.roomRef;
    const held = roomRef === undefined ? undefined : input.roomLayoutSlots.readAccepted(roomRef);
    if (roomRef === undefined || held === undefined || !isRoomRelay(held, roomRef, leave.sessionId)) {
        return 'ended';
    }
    return await drainRoomRelay({
        leave,
        roomRef,
        held,
        stateStore: input.stateStore,
        replacedLayoutOverlapMs: context.middleware.webRtcOverlayMulticastManager.replacedLayoutOverlapMs,
        signal
    });
}

function isRoomRelay(held: OverlayInfo, roomRef: GroupRef, sessionId: string): boolean {
    return isRoomLayoutOverlay(held, roomRef) && isLayoutRelay(held.nextHopsBySessionId ?? {}, sessionId);
}

/**
 * Drains a relay before it leaves (O1): the room re-plans without it while it still relays, and once its snapshot names
 * an accepted layout planned after the drain it keeps relaying for the forwarding half of the overlap. A refused or failed
 * drain ends at once; a drain whose mark or promotion does not show within the cap ends then.
 */
async function drainRoomRelay(input: DrainRoomRelayInput): Promise<RelayDrainEnd> {
    const drained = await writeRelayDrain(input);
    if (drained === 'aborted' || input.signal?.aborted) {
        return 'aborted';
    }
    if (drained === undefined) {
        return 'ended';
    }
    const deadlineMs = Date.now() + RELAY_DRAIN_PROMOTION_CAP_MS;
    const markedAt = readFirstDrainPresenceRevision(input, drained) ??
        await waitForLaterDrainMark(input, drained, deadlineMs);
    const promoted = markedAt === null ? null : await waitForRelayDrainRead({
        input,
        deadlineMs,
        readResult: () => readLayoutPlannedAfterDrain(input, markedAt)
    });
    if (input.signal?.aborted) {
        return 'aborted';
    }
    if (promoted === null) {
        return 'ended';
    }
    const forwardingMs = computeReplacedLayoutForwardingMs(input.replacedLayoutOverlapMs);
    return await sleepWithAbortReason(forwardingMs, input.signal, () => 'aborted').then(
        (): RelayDrainEnd => 'ended',
        (): RelayDrainEnd => 'aborted'
    );
}

/**
 * The drain's answer. A failure the operation's abort caused ends the drain as aborted; any other failure, a server
 * error after the retries or a timed-out command, answers `undefined` as a refusal does. The drain only improves the
 * continuity of a leave, so the relay then leaves at once, as a leaf would.
 */
async function writeRelayDrain(input: DrainRoomRelayInput): Promise<StateGroupWorkflowValue | 'aborted'> {
    return await drainStateGroupPresence(input.leave).catch(() => input.signal?.aborted ? 'aborted' : undefined);
}

/**
 * The mark a later room snapshot shows, for an answer that does not show it. An answer naming the layout the relay holds
 * waits for it: the server judged the drain by that layout too, and the presence summary that shows the mark has not
 * run yet. An answer naming another accepted layout answers null at once: the answer is read after the drain committed,
 * so the server judged the drain by a newer layout, one that has not reached this session, and no mark will come.
 */
async function waitForLaterDrainMark(
    input: DrainRoomRelayInput,
    drained: GroupSnapshot,
    deadlineMs: number
): Promise<number | null> {
    if (!isAcceptedRoomLayoutOverlay(input.held, drained.group)) {
        return null;
    }
    return await waitForRelayDrainRead({ input, deadlineMs, readResult: () => readStoredDrainPresenceRevision(input) });
}

interface WaitForRelayDrainReadInput<T> {
    readonly input: DrainRoomRelayInput;
    readonly deadlineMs: number;
    readonly readResult: () => T | null;
}

/** Waits on the room store for a read that is not null, until the drain's deadline or an abort. */
async function waitForRelayDrainRead<T>(
    { input, deadlineMs, readResult }: WaitForRelayDrainReadInput<T>
): Promise<T | null> {
    return await waitForSettledRead({
        readResult,
        isSettled: (result) => result !== null,
        subscribe: (listener) => input.stateStore.onCacheChange(listener),
        signal: input.signal,
        timeoutMs: deadlineMs - Date.now(),
        toTimedOut: () => null,
        toAborted: () => null
    });
}

/**
 * The presence revision of the first snapshot to show the session draining: the room store's when it already shows the
 * mark, as on a leave retried after its departure failed, where the drain's answer is the room's current snapshot and
 * not the first to show it; else the drain's answer. The answer shows the mark only once the presence summary has run,
 * so when neither shows it the room store's later snapshot is the first to.
 */
function readFirstDrainPresenceRevision(input: DrainRoomRelayInput, drained: GroupSnapshot): number | null {
    return readStoredDrainPresenceRevision(input) ?? toDrainPresenceRevision(drained, input.leave.sessionId);
}

/** The presence revision of a room snapshot that shows the session draining. */
function toDrainPresenceRevision(snapshot: GroupSnapshot | undefined, sessionId: string): number | null {
    return snapshot !== undefined && isGroupSessionDraining(snapshot, sessionId)
        ? snapshot.causalRevision.presenceRevision
        : null;
}

function readStoredDrainPresenceRevision(input: DrainRoomRelayInput): number | null {
    return toDrainPresenceRevision(input.stateStore.findGroupSnapshot(input.roomRef), input.leave.sessionId);
}

/**
 * The room's accepted layout when it was planned after the drain: from a presence revision at or past the first one seen
 * to show the session draining, which the planner leaves out. The session's own held layout needs no comparison: a
 * layout planned after the drain does not name the session, so it is never delivered to it or held by it.
 */
function readLayoutPlannedAfterDrain(input: DrainRoomRelayInput, markedAt: number): GroupLayoutIdentity | null {
    const accepted = input.stateStore.findGroupSnapshot(input.roomRef)?.group.acceptedLayoutIdentity ?? null;
    return accepted !== null && accepted.presenceRevision >= markedAt ? accepted : null;
}
