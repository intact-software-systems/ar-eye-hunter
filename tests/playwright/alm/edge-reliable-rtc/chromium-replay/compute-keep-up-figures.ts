import {
    computeFirstConfirmations,
    toStreamPosition,
    type MessageConfirmation,
    type PageFrame,
    type StreamPosition
} from './compute-first-confirmations.ts';
import type { PageRecording } from './page-recording.ts';
import type { PageCostReading, PageReplay } from './page-replay.ts';
import { toMessageKey } from './to-message-key.ts';

/** A page keeps up when this share of what is due is sent in time and half of the messages are done within this time. */
const KEEPS_UP_SHARE = 0.95;
const KEEPS_UP_HALF_MS = 500;
/** The ranges of a ledger name again what was confirmed before, so a player whose way changed seems to confirm late. */
const LATE_ON_BENCH_AFTER_MS = 1_000;
/** A replay that ends with the messages leaves the last ones no time to be confirmed. */
const LEAST_DRAIN_MS = 2_000;
const UNDRAINED_MARGIN_MS = 1_500;
const NATIVE_NACK = 'al.control.nack';

type Confirmations = ReadonlyMap<string, MessageConfirmation>;

export interface KeepUpInput {
    readonly recording: PageRecording;
    readonly replay: PageReplay;
}

/** The middle and the 95 % value of the time from a message's arrival to its last confirmation sent. */
interface LastConfirmationTimes {
    readonly halfMs: number;
    readonly p95Ms: number;
}

export interface KeepUpFigures {
    readonly keepsUp: boolean;
    readonly mainThreadPercent: number;
    readonly allThreadsPercent: number;
    /** Confirmations due while messages still came, and those of them that the page sent in that time. */
    readonly due: number;
    readonly sentInTime: number;
    readonly live: LastConfirmationTimes;
    readonly bench: LastConfirmationTimes;
    readonly fullyConfirmedMessages: number;
    readonly messages: number;
    readonly given: number;
    readonly triesRefused: number;
    readonly sentPastLimit: number;
    readonly sentOverLimit: number;
    readonly mostUnsentBytes: number;
    readonly nacks: number;
    /** As the reading tool first had it: what is not due still counted in the time to the last confirmation. */
    readonly asFirstRead: { readonly keepsUp: boolean; readonly halfMs: number; };
    readonly notDue: { readonly noLongerAskedFor: number; readonly lateOnBench: number; };
}

interface DueConfirmations {
    readonly due: Confirmations;
    readonly notDue: KeepUpFigures['notDue'];
}

/** Whether the replayed page kept up, against the confirmations that the bench's page sent for the same messages. */
export function computeKeepUpFigures({ recording, replay }: KeepUpInput): KeepUpFigures {
    const frames = toPageFrames(recording);
    const copies = frames.filter(({ way, text }) => way === 'in' && toMessageKey(text) !== undefined);
    const sent = replay.got.map(({ atMs, text }): PageFrame => ({ atMs, text, way: 'out' }));
    const cameOnBench = toFirstTimes(copies.map(({ atMs, text }) => [toMessageKey(text)!, atMs]));
    const readable = toReadableMessages(cameOnBench, replay);
    const live = toConfirmationsOf(readable, computeFirstConfirmations([...copies, ...sent]));
    const { due, notDue } = computeDueConfirmations(
        toConfirmationsOf(readable, computeFirstConfirmations(frames)),
        { live, copies, cameOnBench, ownSessionId: replay.record.sessionId }
    );
    const liveDue = new Map([...live].filter(([name]) => due.has(name)));
    const came = toFirstTimes(replay.peer.copies);
    const times = computeTimesToLast(liveDue, due, came);
    const firstReadTimes = computeTimesToLast(live, due, came);
    const inTime = (confirmations: Confirmations) =>
        [...confirmations.values()].filter(({ atMs }) => atMs <= replay.lastMs).length;
    const counts = { due: inTime(due), sentInTime: inTime(liveDue) };
    return {
        keepsUp: computeKeepsUp(counts, times),
        ...computeProcessorShares(replay.costs),
        ...counts,
        live: toLastConfirmationTimes(times),
        bench: toLastConfirmationTimes(computeTimesToLast(due, due, cameOnBench).filter(Number.isFinite)),
        fullyConfirmedMessages: times.filter(Number.isFinite).length,
        messages: times.length,
        ...toChannelFigures(replay),
        asFirstRead: { keepsUp: computeKeepsUp(counts, firstReadTimes), halfMs: computeQuantile(firstReadTimes, 0.5) },
        notDue
    };
}

function toPageFrames({ notes }: PageRecording): readonly PageFrame[] {
    return notes.flatMap((note) =>
        note.kind === 'rtc-in' || note.kind === 'rtc-out'
            ? [{ atMs: note.atMs, text: note.text, way: note.kind === 'rtc-in' ? 'in' : 'out' }]
            : []
    );
}

function toFirstTimes(times: readonly (readonly [messageKey: string, atMs: number])[]): ReadonlyMap<string, number> {
    // The first of a key wins.
    return new Map(times.toReversed());
}

function toReadableMessages(
    cameOnBench: ReadonlyMap<string, number>,
    { lastMs, endMs }: PageReplay
): ReadonlySet<string> {
    const untilMs = lastMs - (endMs - lastMs < LEAST_DRAIN_MS ? UNDRAINED_MARGIN_MS : 0);
    return new Set([...cameOnBench].filter(([, atMs]) => atMs <= untilMs).map(([messageKey]) => messageKey));
}

function toConfirmationsOf(messageKeys: ReadonlySet<string>, confirmations: Confirmations): Confirmations {
    return new Map([...confirmations].filter(([, { messageKey }]) => messageKeys.has(messageKey)));
}

/** Leaves out, for every way alike, what the bench's page confirmed but no replay has to. */
function computeDueConfirmations(recorded: Confirmations, given: {
    readonly live: Confirmations;
    readonly copies: readonly PageFrame[];
    readonly cameOnBench: ReadonlyMap<string, number>;
    readonly ownSessionId: string;
}): DueConfirmations {
    const isForgotten = createIsForgotten(given.copies);
    const due = new Map<string, MessageConfirmation>();
    let noLongerAskedFor = 0;
    let lateOnBench = 0;
    for (const [name, confirmation] of recorded) {
        const { messageKey, confirmer, atMs } = confirmation;
        if (confirmer === given.ownSessionId && !given.live.has(name) && isForgotten(messageKey)) {
            noLongerAskedFor += 1;
        }
        else if (atMs - given.cameOnBench.get(messageKey)! > LATE_ON_BENCH_AFTER_MS) {
            lateOnBench += 1;
        }
        else {
            due.set(name, confirmation);
        }
    }
    return { due, notDue: { noLongerAskedFor, lateOnBench } };
}

/**
 * A sender with a ledger names its lowest open message in each copy, and a page confirms nothing below that. So the
 * page's own confirmation of such a message is not due any more once a copy says so.
 */
function createIsForgotten(copies: readonly PageFrame[]): (messageKey: string) => boolean {
    const placeByKey = new Map<string, StreamPosition>();
    const lowestOpenByStream = new Map<string, number>();
    for (const { text } of copies) {
        const place = toStreamPosition(text);
        if (place !== undefined) {
            const { stream, lowestOpenPosition } = place;
            placeByKey.set(toMessageKey(text)!, place);
            lowestOpenByStream.set(stream, Math.max(lowestOpenByStream.get(stream) ?? 0, lowestOpenPosition));
        }
    }
    return (messageKey) => {
        const place = placeByKey.get(messageKey);
        return place !== undefined && place.position < lowestOpenByStream.get(place.stream)!;
    };
}

/** Of each message with a confirmation due. One whose last confirmation never came took for ever: it is late, not absent. */
function computeTimesToLast(
    confirmations: Confirmations,
    due: Confirmations,
    came: ReadonlyMap<string, number>
): readonly number[] {
    const toTimesByMessage = (some: Confirmations) => Map.groupBy([...some.values()], ({ messageKey }) => messageKey);
    const confirmed = toTimesByMessage(confirmations);
    return [...toTimesByMessage(due)].map(([messageKey, { length }]) => {
        const times = confirmed.get(messageKey) ?? [];
        const cameAtMs = came.get(messageKey);
        return cameAtMs === undefined || times.length < length
            ? Infinity
            : Math.max(...times.map(({ atMs }) => atMs)) - cameAtMs;
    });
}

function computeKeepsUp(
    { due, sentInTime }: Pick<KeepUpFigures, 'due' | 'sentInTime'>,
    timesToLast: readonly number[]
): boolean {
    return sentInTime >= KEEPS_UP_SHARE * due && computeQuantile(timesToLast, 0.5) <= KEEPS_UP_HALF_MS;
}

function toLastConfirmationTimes(times: readonly number[]): LastConfirmationTimes {
    return { halfMs: computeQuantile(times, 0.5), p95Ms: computeQuantile(times, 0.95) };
}

/** The value a share `fraction` of the way from the first to the last of the sorted ones, rounded down. */
function computeQuantile(values: readonly number[], fraction: number): number {
    return values.toSorted((left, right) => left - right)[Math.trunc(fraction * (values.length - 1))] ?? NaN;
}

/** In % of one processor, from the first reading to the last. */
function computeProcessorShares(
    costs: readonly PageCostReading[]
): Pick<KeepUpFigures, 'mainThreadPercent' | 'allThreadsPercent'> {
    const [first, last] = [costs[0]!, costs.at(-1)!];
    const tookMs = last.atMs - first.atMs;
    return {
        mainThreadPercent: 100 * (last.taskS - first.taskS) * 1_000 / tookMs,
        allThreadsPercent: Object.entries(last.threads)
            .reduce((sum, [name, ms]) => sum + (ms - (first.threads[name] ?? 0)) / tookMs * 100, 0)
    };
}

function toChannelFigures({ record, seen, got }: PageReplay) {
    return {
        given: record.receipts.length,
        triesRefused: Object.entries(seen.tries)
            .reduce((sum, [answer, count]) => sum + (answer.includes(' sent:') ? 0 : count), 0),
        sentPastLimit: seen.sentPastLimit,
        sentOverLimit: seen.sentOverLimit,
        mostUnsentBytes: seen.mostUnsent,
        nacks: got.filter(({ text }) => text.includes(NATIVE_NACK)).length
    };
}
