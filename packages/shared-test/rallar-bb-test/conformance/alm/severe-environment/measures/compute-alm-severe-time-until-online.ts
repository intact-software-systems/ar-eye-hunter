import type { AlmSevereRunDeliveries } from './compute-alm-severe-deliveries.ts';
import {
    computeAlmSeverePlayerSlots,
    computeAlmSevereRoomSlots,
    type AlmSevereJudgedSlot
} from './compute-alm-severe-online-slots.ts';

/**
 * To the start of the first slot from which every later one of the recovery phase is online. `not-recovered` is a last
 * slot that is offline, and `not-judged` one or more slots without a verdict on which the answer hangs.
 */
export type AlmSevereTimeUntilOnline =
    | Readonly<{ kind: 'online'; afterMs: number; }>
    | Readonly<{ kind: 'not-recovered' | 'not-judged'; }>;

/** `never-left-online` is a room with no other slot in the bad phase or after it, which had nothing to recover from. */
export type AlmSevereRoomTimeUntilOnline = AlmSevereTimeUntilOnline | Readonly<{ kind: 'never-left-online'; }>;

/** From the network's return, in slots counted from it. */
export function computeAlmSevereRoomTimeUntilOnline(run: AlmSevereRunDeliveries): AlmSevereRoomTimeUntilOnline {
    const { phases, networkReturnedAtEpochMs } = run.record;
    const bad = computeAlmSevereRoomSlots(run, phases.bad);
    const returned = computeAlmSevereRoomSlots(run, {
        startsAtEpochMs: networkReturnedAtEpochMs,
        endsAtEpochMs: phases.recovery.endsAtEpochMs
    });
    const untilOnline = computeTimeUntilOnline(returned, networkReturnedAtEpochMs);
    const wasOffline = [...bad, ...returned].some(({ verdict }) => verdict === 'offline');
    if (untilOnline.kind !== 'online' || wasOffline) {
        return untilOnline;
    }
    return { kind: bad.some(({ verdict }) => verdict === 'not-judged') ? 'not-judged' : 'never-left-online' };
}

/** Of one player, from the instant and in slots counted from it. */
export function computeAlmSeverePlayerTimeUntilOnline(
    run: AlmSevereRunDeliveries,
    playerId: string,
    fromEpochMs: number
): AlmSevereTimeUntilOnline {
    const slots = computeAlmSeverePlayerSlots(run, playerId, {
        startsAtEpochMs: fromEpochMs,
        endsAtEpochMs: run.record.phases.recovery.endsAtEpochMs
    });
    return computeTimeUntilOnline(slots, fromEpochMs);
}

function computeTimeUntilOnline(slots: readonly AlmSevereJudgedSlot[], fromEpochMs: number): AlmSevereTimeUntilOnline {
    const stayed = slots.slice(slots.findLastIndex(({ verdict }) => verdict === 'offline') + 1);
    if (slots.length > 0 && stayed.length === 0) {
        return { kind: 'not-recovered' };
    }
    if (stayed.length === 0 || stayed.some(({ verdict }) => verdict === 'not-judged')) {
        return { kind: 'not-judged' };
    }
    return { kind: 'online', afterMs: stayed[0].startsAtEpochMs - fromEpochMs };
}
