import type { AlmSevereListedReading, AlmSeverePlayerRecord, AlmSevereTimeSpan } from './alm-severe-run-record.ts';
import type { AlmSevereRunDeliveries } from './compute-alm-severe-deliveries.ts';
import { computeAlmSevereSlots, hasAlmSevereUnofferedMessage, isInAlmSevereSpan } from './compute-alm-severe-slots.ts';

export type AlmSevereOnlineVerdict = 'online' | 'offline' | 'not-judged';

export interface AlmSevereJudgedSlot extends AlmSevereTimeSpan {
    readonly verdict: AlmSevereOnlineVerdict;
}

/** One condition of online: `unknown` where the record does not settle it. */
type ConditionAnswer = 'met' | 'not-met' | 'unknown';

/** Two reads missed in a row, at one a second; an older answer says nothing of the slot. */
const OLDEST_LISTED_READING_MS = 2000;

/** The span's slots for one player: online while connected, listed, and given every command due to them. */
export function computeAlmSeverePlayerSlots(
    run: AlmSevereRunDeliveries,
    playerId: string,
    span: AlmSevereTimeSpan
): readonly AlmSevereJudgedSlot[] {
    const players = run.record.players.filter((player) => player.playerId === playerId);
    return players.flatMap((player) =>
        computeAlmSevereSlots(span).map((slot) => ({ ...slot, verdict: computePlayerVerdict(run, player, slot) }))
    );
}

/** The span's slots for the room: offline when any player is, and online when every player is. */
export function computeAlmSevereRoomSlots(
    run: AlmSevereRunDeliveries,
    span: AlmSevereTimeSpan
): readonly AlmSevereJudgedSlot[] {
    const players = run.record.players.map(({ playerId }) => computeAlmSeverePlayerSlots(run, playerId, span));
    return computeAlmSevereSlots(span).map((slot, index) => {
        const verdicts = players.map((slots) => slots[index].verdict);
        if (verdicts.includes('offline')) {
            return { ...slot, verdict: 'offline' };
        }
        return { ...slot, verdict: verdicts.includes('not-judged') ? 'not-judged' : 'online' };
    });
}

/** A command still under way leaves the slot open even where another condition is not met: its slot is not over. */
function computePlayerVerdict(
    run: AlmSevereRunDeliveries,
    player: AlmSeverePlayerRecord,
    slot: AlmSevereTimeSpan
): AlmSevereOnlineVerdict {
    const delivering = computeDelivering(run, player.playerId, slot);
    if (delivering === 'unknown') {
        return 'not-judged';
    }
    const listed = computeListed(player.listedReadings, slot);
    if (delivering === 'not-met' || listed === 'not-met' || !isConnectedThroughout(player, slot)) {
        return 'offline';
    }
    return listed === 'unknown' ? 'not-judged' : 'online';
}

/** A slot in which no command was due to the player and none was sent has nothing to fail, so the condition is met. */
function computeDelivering(run: AlmSevereRunDeliveries, playerId: string, slot: AlmSevereTimeSpan): ConditionAnswer {
    const fates = run.deliveries
        .filter(({ kind, receiver, sentAtEpochMs }) =>
            kind === 'command' && receiver === playerId && isInAlmSevereSpan(sentAtEpochMs, slot)
        )
        .map(({ fate }) => fate);
    if (fates.some(({ kind }) => kind === 'can-still-arrive')) {
        return 'unknown';
    }
    const isUnoffered = run.record.streams.some((stream) =>
        stream.kind === 'command' && stream.sender !== playerId && hasAlmSevereUnofferedMessage(stream, slot)
    );
    return !isUnoffered && fates.every((fate) => fate.kind === 'arrived' && fate.inTime) ? 'met' : 'not-met';
}

/**
 * Every answer read in the slot says listed. A slot whose read failed or came late takes the last answer before it,
 * since the profile's own read says nothing of the player and the next answer shows what changed.
 */
function computeListed(readings: readonly AlmSevereListedReading[], slot: AlmSevereTimeSpan): ConditionAnswer {
    const answers = readings.filter(({ answer }) => answer !== 'failed');
    const inSlot = answers.filter(({ atEpochMs }) => isInAlmSevereSpan(atEpochMs, slot));
    if (inSlot.length > 0) {
        return inSlot.every(({ answer }) => answer === 'listed') ? 'met' : 'not-met';
    }
    const last = answers.findLast(({ atEpochMs }) => atEpochMs < slot.startsAtEpochMs);
    if (last === undefined || slot.startsAtEpochMs - last.atEpochMs > OLDEST_LISTED_READING_MS) {
        return 'unknown';
    }
    return last.answer === 'listed' ? 'met' : 'not-met';
}

/** Within one connection: two that touch had a break between them. */
function isConnectedThroughout(player: AlmSeverePlayerRecord, slot: AlmSevereTimeSpan): boolean {
    return player.connected.some(({ startsAtEpochMs, endsAtEpochMs }) =>
        startsAtEpochMs <= slot.startsAtEpochMs && endsAtEpochMs >= slot.endsAtEpochMs
    );
}
