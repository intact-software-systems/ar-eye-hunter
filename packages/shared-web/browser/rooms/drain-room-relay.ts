import { waitForSettledRead } from '@shared-web/browser/connection/wait-for-settled-read.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { isGroupSessionDraining } from '@shared/api/group-client-views.ts';
import { resolveGroupLayoutRole, type GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { computeReplacedLayoutForwardingMs } from '@shared/multicast/room-authority/resolve-rtc-room-routing-edges.ts';
import { isRoomLayoutOverlay } from '@shared/repository/is-accepted-room-layout-overlay.ts';
import { sleepWithAbortReason } from '@shared/resilience/timing/sleep-with-abort-reason.ts';

import { drainStateGroupPresence, type LeaveStateGroupInput } from './room-group-state-workflows.ts';
import type { RallarRoomStateStorePort } from './room-state-store.ts';

/**
 * How long a draining relay waits for its room to promote a layout past the one it holds before it leaves anyway. The
 * drain's re-plan is due at once, floored at the planned layout's 1,000 ms age, then planned, promoted through AppInbox
 * and delivered in the room snapshot: #995 measured a leave's whole re-plan at 0.8 to 1.6 s with a 500 ms debounce in
 * it. Five seconds gives the planner and the promotion several times that under load and bounds the leave when the
 * promotion never comes.
 */
export const RELAY_DRAIN_PROMOTION_CAP_MS = 5_000;

export interface DrainRoomRelayInput {
    readonly leave: LeaveStateGroupInput;
    readonly roomRef: GroupRef;
    readonly stateStore: Pick<RallarRoomStateStorePort, 'findGroupSnapshot' | 'onCacheChange'>;
    readonly replacedLayoutOverlapMs: number;
    readonly signal: AbortSignal | undefined;
}

/** A session relays when its accepted room layout gives it two or more neighbours; only a relay drains before it leaves. */
export function isRoomRelay(accepted: OverlayInfo | undefined, roomRef: GroupRef): boolean {
    return isRoomLayoutOverlay(accepted, roomRef) && accepted.nextHopSessionIds.length >= 2;
}

/**
 * Drains a relay before it leaves (O1): the room re-plans without it while it still relays, and once its snapshot names
 * a later accepted layout it keeps relaying for the forwarding half of the overlap. A drain answered without marking the
 * session, or refused, a promotion that does not come within the cap, and an abort each end the drain at once.
 */
export async function drainRoomRelay(input: DrainRoomRelayInput): Promise<void> {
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
