import type { ALStoreDurability } from '../../../al-contracts/al-policy.ts';
import { isALDurableWorkShared, type ALDurableWorkOwnership } from '../../work/al-durable-work-ownership.ts';
import { AL_WORK_PROBE_EVERY_ROUND } from '../../work/al-work-loop.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import { AL_INBOUND_ROTATION_WINDOW_MS } from './compute-al-inbound-rotation-window.ts';

/**
 * How long a session's durable lane remembers that it holds no row: half the shortest idle gap. The engine doubles
 * its wait from one idle pass to the next, at most triples it with the jitter, so a pass this soon after a walk is
 * never followed by a wait at the idle ceiling. A page going idle finds a row nobody announced within the longest idle
 * gap, as an idle page does, plus this bound where another task's timed pass started nothing.
 */
export const AL_INBOUND_EMPTY_LANE_MEMORY_MS = AL_INBOUND_ROTATION_WINDOW_MS / 2;

/**
 * Only a session's durable lane remembers: other processes write the WS server's rows and tell it nothing, and a
 * volatile lane reads memory only, which its probe also sweeps.
 */
export function resolveALInboundReadinessMemoryMs(
    lane: ALStoreDurability,
    orderingObserver: ALOrderingObserver
): number {
    return lane === 'durable' && orderingObserver === 'addressed'
        ? AL_INBOUND_EMPTY_LANE_MEMORY_MS
        : AL_WORK_PROBE_EVERY_ROUND;
}

/**
 * A probe's answer stands only when its walk read no row, since a held row turns eligible without a commit -- a consumer
 * registers, a snapshot refreshes -- and only where no other tab may write one and tell this one nothing.
 */
export function mayALInboundProbeAnswerStand(
    walkedRow: boolean,
    ownership: ALDurableWorkOwnership | undefined
): boolean {
    return !walkedRow && !isALDurableWorkShared(ownership);
}
