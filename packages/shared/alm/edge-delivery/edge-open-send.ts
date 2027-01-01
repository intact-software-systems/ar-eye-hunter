import type { EdgeRoundTrips } from './edge-round-trips.ts';
import type { EdgeSendStream } from './edge-send-streams.ts';
import type { EdgeSenderLedger } from './edge-sender-ledger.ts';

/** One that is credited and one more that gives time to read. With a third, a page that stops irregularly misses the hand-over more often. */
const MAX_STANDSTILLS = 2;

/** What the sender waits for from one recipient that has not confirmed. */
interface OwedConfirmation {
    /** The number of the message's last copy that named the recipient. */
    readonly lastCopy: number;
    /** Each next hop may refuse the copy, which counts as one refusal. */
    readonly isLastCopyRefused: boolean;
    /** The copies that left for the recipient; one that the carrier refused does not count. */
    readonly sentCopies: number;
    readonly waitMs: number;
    readonly dueAtMs: number;
    /** Why the next copy goes: only a wait that ran out while the page ran says something about the recipient's round trip. */
    readonly dueFor: 'timeout' | 'refusal' | 'ask' | 'standstill';
}

interface SentCopy {
    /** When it left the page for its first neighbour, and until then when the carrier was offered it. */
    readonly atMs: number;
    readonly hasLeft: boolean;
}

/** A send of the sender's ledger that somebody has not confirmed. */
export interface EdgeOpenSend<Message> {
    readonly send: EdgeSenderLedger.Send<Message>;
    readonly stream: EdgeSendStream;
    readonly position: number;
    /** Undefined until a copy left the page: a wait for an open channel takes nothing of the time for confirmations. */
    endsAtMs: number | undefined;
    /** How often time in which the page stood still was passed over for it. */
    standstills: number;
    /** The carrier still decides on the first copy, and may refuse it: no second one goes before that. */
    isAdmitting: boolean;
    /** By its number less one; refused ones too. */
    readonly copies: SentCopy[];
    /** The frame of each copy, by its number, that is the last one of a recipient that still owes a confirmation. */
    readonly openFrameIds: Map<number, string>;
    readonly owed: Map<string, OwedConfirmation>;
}

/** The wait for the answer to the copy starts now: until it left, it may have waited for an open channel. */
export function acceptEdgeCopyDeparture<Message>(
    opened: EdgeOpenSend<Message>,
    number: number,
    { leftAtMs, confirmationHoldMs }: { readonly leftAtMs: number; readonly confirmationHoldMs: number; }
): void {
    opened.copies[number - 1] = { atMs: leftAtMs, hasLeft: true };
    for (const [recipient, owed] of opened.owed) {
        if (owed.lastCopy === number && owed.dueFor === 'timeout') {
            opened.owed.set(recipient, { ...owed, dueAtMs: leftAtMs + confirmationHoldMs + owed.waitMs });
        }
    }
}

/** The copy does not count for those whose last one it is, and each of them is due for another at `dueAtMs`. */
export function acceptEdgeCopyRefusal<Message>(opened: EdgeOpenSend<Message>, number: number, dueAtMs: number): void {
    for (const [recipient, owed] of opened.owed) {
        if (owed.lastCopy === number && !owed.isLastCopyRefused) {
            opened.owed.set(recipient, {
                ...owed,
                isLastCopyRefused: true,
                sentCopies: owed.sentCopies - 1,
                dueAtMs,
                dueFor: 'refusal'
            });
        }
    }
}

/**
 * A copy that left before the page knew how fast its network is waits by what the page knows now: confirmations of the
 * same message tell a player who missed it from a network that is slow.
 */
export function waitAsEdgeMeasured<Message>(
    opened: EdgeOpenSend<Message>,
    roundTrips: EdgeRoundTrips,
    change: 'longer' | 'shorter'
): void {
    for (const [recipient, owed] of opened.owed) {
        const waitMs = roundTrips.getMeasuredWaitMs(recipient);
        const isChanged = waitMs !== undefined &&
            (change === 'longer' ? waitMs > owed.waitMs : waitMs < owed.waitMs);
        if (owed.dueFor === 'timeout' && isChanged) {
            opened.owed.set(recipient, { ...owed, waitMs, dueAtMs: owed.dueAtMs - owed.waitMs + waitMs });
        }
    }
}

/**
 * A page that was frozen, or whose device slept, has yet to read what came meanwhile. That time does not count, as the
 * time without a page does not (D1406): the send ends as much later, and whoever is still missing gets a copy after one
 * more wait. Never two such waits in a row, so that a page whose timers are always that late sends too. A page that
 * stands still again only gets the time to read, and only once more, so that the fallback carrier has its turn.
 * Answers whether the send's times moved.
 */
export function passOverEdgeStandstill<Message>(opened: EdgeOpenSend<Message>, maxMs: number, nowMs: number): boolean {
    if (opened.endsAtMs === undefined) {
        return false;
    }
    const standstillMs = nowMs - computeEarliestEdgeDueAtMs([opened]);
    if (standstillMs <= maxMs || opened.standstills === MAX_STANDSTILLS) {
        return false;
    }
    opened.standstills += 1;
    const creditMs = opened.standstills === 1 ? standstillMs : 0;
    const endsAtMs = Math.max(opened.endsAtMs + creditMs, nowMs + maxMs);
    opened.endsAtMs = Math.min(endsAtMs, opened.send.expiresAtMs);
    for (const [recipient, owed] of opened.owed) {
        if (owed.dueAtMs <= nowMs && owed.dueFor !== 'standstill') {
            opened.owed.set(recipient, { ...owed, dueAtMs: nowMs + owed.waitMs, dueFor: 'standstill' });
        }
    }
    return true;
}

/** Notes the frame of the newest copy, and answers those that no recipient waits for since. */
export function replaceEdgeFrames<Message>(
    { openFrameIds, owed, copies }: EdgeOpenSend<Message>,
    frameId: string
): readonly string[] {
    const owedCopies = new Set([...owed.values()].map(({ lastCopy }) => lastCopy));
    const replaced = [...openFrameIds].filter(([copyNumber]) => !owedCopies.has(copyNumber));
    replaced.forEach(([copyNumber]) => openFrameIds.delete(copyNumber));
    openFrameIds.set(copies.length, frameId);
    return replaced.map(([, replacedFrameId]) => replacedFrameId);
}

export function computeEarliestEdgeDueAtMs<Message>(sends: Iterable<EdgeOpenSend<Message>>): number {
    let earliestMs = Infinity;
    for (const opened of sends) {
        earliestMs = Math.min(earliestMs, getEdgeEndsAtMs(opened));
        for (const { dueAtMs } of opened.isAdmitting ? [] : opened.owed.values()) {
            earliestMs = Math.min(earliestMs, dueAtMs);
        }
    }
    return earliestMs;
}

export function getEdgeEndsAtMs<Message>({ endsAtMs, send }: EdgeOpenSend<Message>): number {
    return endsAtMs ?? send.expiresAtMs;
}

export function toEdgeReceipt<Message>(
    { send, endsAtMs, owed, openFrameIds }: EdgeOpenSend<Message>
): EdgeSenderLedger.Receipt<Message> {
    return {
        msgId: send.msgId,
        message: send.message,
        confirmed: send.audience.filter((recipient) => !owed.has(recipient)),
        missing: send.audience.filter((recipient) => owed.has(recipient)),
        openFrameIds: [...openFrameIds.values()],
        hasFallback: send.hasFallback,
        isSaved: send.isSaved,
        endsAtMs,
        endAfterMs: send.endAfterMs
    };
}
