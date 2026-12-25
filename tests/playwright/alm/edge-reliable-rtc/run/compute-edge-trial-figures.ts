import {
    EDGE_TRIAL_CACHE_REQUEST_TYPE_ID,
    EDGE_TRIAL_CACHED_TYPE_ID,
    EDGE_TRIAL_CONFIRMATION_TYPE_ID,
    EDGE_TRIAL_DATA_TYPE_ID,
    type EdgeTrialCacheCounts
} from '../edge-trial-contract.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from './run-edge-trial.ts';

/** A pair counts only when both ends stayed this long after the send: a message is given up after 8 s. */
const PAIR_STAY_MS = 9_000;
/** An arrival later than this was repaired, or waited for a link. */
const LATE_ARRIVAL_MS = 500;
const CONTROL_ACK_TYPE = /^al\.control\.ack\./;

export interface EdgeTrialFigures {
    readonly messages: number;
    readonly pairs: number;
    readonly missed: number;
    /** Pairs of a message that no recipient got, apart from those a relay lost. */
    readonly missedOfMessagesNobodyGot: number;
    readonly duplicates: number;
    readonly late: number;
    readonly lateMedianMs: number | undefined;
    readonly lateP95Ms: number | undefined;
    readonly dataFramesPerMessage: number;
    readonly ackFramesPerMessage: number;
    readonly bytesPerMessage: number;
    readonly busiestPageBytesPerSecond: number;
    readonly cpuShareMean: number;
    readonly cpuShareMax: number;
    readonly signaturesPerMessage: number;
    readonly verificationsPerMessage: number;
    readonly lostFrames: number;
    readonly cache: Omit<EdgeTrialCacheCounts, 'peakBytes'> & {
        readonly peakBytesOfOnePage: number;
        readonly bytesPerMessage: number;
    };
    readonly resends: number;
    readonly states: Readonly<Record<string, number>>;
    /** Messages stated acknowledged although a counted pair of them was missed. */
    readonly falselyAcknowledged: number;
    readonly refusals: Readonly<Record<string, number>>;
    readonly errors: readonly string[];
    readonly hostBusyShare: number;
}

export function computeEdgeTrialFigures(run: EdgeTrialRun): EdgeTrialFigures {
    const { participants } = run;
    const bySession = new Map(participants.map((participant) => [participant.sessionId, participant]));
    const arrivals = new Map(participants.map((participant) => [participant.sessionId, toArrivals(participant)]));
    const states: Record<string, number> = {};
    const latencies: number[] = [];
    let pairs = 0;
    let missed = 0;
    let missedOfMessagesNobodyGot = 0;
    let falselyAcknowledged = 0;
    const messages = participants.flatMap((sender) =>
        sender.sends.filter(({ audience }) => audience.length > 0).map((send) => ({ sender, send }))
    );
    for (const { sender, send } of messages) {
        if (!staysAfter(sender, send.atMs)) {
            continue;
        }
        states[send.state] = (states[send.state] ?? 0) + 1;
        const recipients = send.audience.flatMap((id) => bySession.get(id) ?? []).filter((recipient) =>
            staysAfter(recipient, send.atMs)
        );
        const arrivedAtMs = recipients.map((recipient) => arrivals.get(recipient.sessionId)!.get(send.key)?.[0]);
        const lost = arrivedAtMs.filter((atMs) => atMs === undefined).length;
        pairs += recipients.length;
        missed += lost;
        missedOfMessagesNobodyGot += lost === recipients.length ? lost : 0;
        falselyAcknowledged += lost > 0 && send.state === 'acknowledged' ? 1 : 0;
        latencies.push(...arrivedAtMs.flatMap((atMs) => atMs === undefined ? [] : [atMs - send.atMs]));
    }
    const late = latencies.filter((ms) => ms > LATE_ARRIVAL_MS).sort((left, right) => left - right);
    const total = messages.length;
    const cpuShares = participants.filter(({ measuredMs }) => measuredMs > 10_000).map(({ taskMs, measuredMs }) =>
        taskMs / measuredMs
    );
    return {
        messages: total,
        pairs,
        missed,
        missedOfMessagesNobodyGot,
        duplicates: participants.reduce(
            (sum, { receipts }) => sum + receipts.length - new Set(receipts.map(({ key }) => key)).size,
            0
        ),
        late: late.length,
        lateMedianMs: computeNearestRank(late, 0.5),
        lateP95Ms: computeNearestRank(late, 0.95),
        dataFramesPerMessage: round(
            sumFrames(participants, (typeId) => typeId === EDGE_TRIAL_DATA_TYPE_ID, 'frames') / total
        ),
        ackFramesPerMessage: round(sumFrames(participants, isAckType, 'frames') / total),
        bytesPerMessage: Math.round(
            sumFrames(participants, (typeId) => typeId === EDGE_TRIAL_DATA_TYPE_ID || isAckType(typeId), 'bytes') /
                total
        ),
        busiestPageBytesPerSecond: Math.round(Math.max(
            ...participants.filter(({ measuredMs }) => measuredMs > 10_000)
                .map((participant) => sumFrames([participant], () => true, 'bytes') / participant.measuredMs * 1_000)
        )),
        cpuShareMean: round(cpuShares.reduce((sum, share) => sum + share, 0) / cpuShares.length),
        cpuShareMax: round(Math.max(...cpuShares)),
        signaturesPerMessage: round(participants.reduce((sum, { signatures }) => sum + signatures, 0) / total),
        verificationsPerMessage: round(participants.reduce((sum, { verifications }) => sum + verifications, 0) / total),
        lostFrames: participants.reduce((sum, { lostFrames }) => sum + lostFrames, 0),
        cache: sumCacheCounts(participants, total),
        resends: participants.reduce((sum, { resends }) => sum + resends, 0),
        states,
        falselyAcknowledged,
        refusals: sumCounts(participants.map(({ refusals }) => refusals)),
        errors: [...new Set(participants.flatMap(({ errors }) => errors))],
        hostBusyShare: round(run.hostBusyShare)
    };
}

function staysAfter(participant: EdgeTrialParticipant, sentAtMs: number): boolean {
    return participant.leftAtMs === undefined || participant.leftAtMs > sentAtMs + PAIR_STAY_MS;
}

function toArrivals({ receipts }: EdgeTrialParticipant): ReadonlyMap<string, readonly number[]> {
    const arrivals = new Map<string, number[]>();
    for (const { key, atMs } of receipts) {
        arrivals.set(key, [...arrivals.get(key) ?? [], atMs]);
    }
    return arrivals;
}

function isAckType(typeId: string): boolean {
    return typeId === EDGE_TRIAL_CONFIRMATION_TYPE_ID || CONTROL_ACK_TYPE.test(typeId);
}

function sumFrames(
    participants: readonly EdgeTrialParticipant[],
    isCounted: (typeId: string) => boolean,
    field: 'frames' | 'bytes'
): number {
    return participants.flatMap(({ sentFrames }) => Object.entries(sentFrames))
        .reduce((sum, [typeId, count]) => sum + (isCounted(typeId) ? count[field] : 0), 0);
}

function sumCacheCounts(participants: readonly EdgeTrialParticipant[], messages: number): EdgeTrialFigures['cache'] {
    const sum = (field: keyof EdgeTrialCacheCounts) =>
        participants.reduce((total, { cache }) => total + cache[field], 0);
    return {
        requests: sum('requests'),
        misses: sum('misses'),
        lentFrames: sum('lentFrames'),
        doubleRepairs: sum('doubleRepairs'),
        peakBytesOfOnePage: Math.max(...participants.map(({ cache }) => cache.peakBytes)),
        bytesPerMessage: Math.round(sumFrames(participants, isCacheType, 'bytes') / messages)
    };
}

function isCacheType(typeId: string): boolean {
    return typeId === EDGE_TRIAL_CACHED_TYPE_ID || typeId === EDGE_TRIAL_CACHE_REQUEST_TYPE_ID;
}

function sumCounts(counts: readonly Readonly<Record<string, number>>[]): Readonly<Record<string, number>> {
    const total: Record<string, number> = {};
    for (const [reason, count] of counts.flatMap((each) => Object.entries(each))) {
        total[reason] = (total[reason] ?? 0) + count;
    }
    return total;
}

function computeNearestRank(sorted: readonly number[], share: number): number | undefined {
    return sorted[Math.ceil(sorted.length * share) - 1];
}

function round(value: number): number {
    return Math.round(value * 100) / 100;
}
