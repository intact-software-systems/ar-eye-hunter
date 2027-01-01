import {
    EDGE_DELIVERY_CONFIRMATION_TYPE_IDS,
    EDGE_DELIVERY_COPY_TYPE_IDS,
    EDGE_TRIAL_CACHE_REQUEST_TYPE_ID,
    EDGE_TRIAL_CACHED_TYPE_ID,
    EDGE_TRIAL_CONFIRMATION_TYPE_ID,
    EDGE_TRIAL_DATA_TYPE_ID,
    type EdgeTrialCacheCounts,
    type EdgeTrialWebSocketDirection
} from '../edge-trial-contract.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from './run-edge-trial.ts';

/** A page measured for less than this says little about a rate. */
const LEAST_MEASURED_MS = 10_000;
export const CONTROL_ACK_TYPE = /^al\.control\.ack\./;

/** One direction of the WebSockets of all pages together, joining the room included. */
export interface EdgeTrialWebSocketFigures {
    readonly dataFramesPerMessage: number;
    readonly confirmationFramesPerMessage: number;
    /** Of data and confirmations, before compression. */
    readonly bytesPerMessage: number;
    readonly otherFramesPerMessage: number;
    readonly otherBytesPerMessage: number;
}

export interface EdgeTrialLoadFigures {
    /** Data channel frames alone; `webSocket` has the rest. */
    readonly dataFramesPerMessage: number;
    readonly ackFramesPerMessage: number;
    readonly bytesPerMessage: number;
    /** What the busiest page put on its data channels. */
    readonly busiestPageFramesPerSecond: number;
    readonly busiestPageBytesPerSecond: number;
    /** Undefined for a run recorded before the trial counted it. */
    readonly webSocket: Readonly<Record<'sent' | 'received', EdgeTrialWebSocketFigures>> | undefined;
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
    readonly longestLedgerDelayMs: number;
}

export function computeEdgeTrialLoadFigures(
    { participants, input: { drainMs } }: EdgeTrialRun,
    messages: number
): EdgeTrialLoadFigures {
    const measured = participants.filter(({ measuredMs }) => measuredMs > LEAST_MEASURED_MS);
    const cpuShares = measured.map(({ taskMs, measuredMs }) => taskMs / measuredMs);
    // A page that stayed was read after the drain, and its frames were counted until then.
    const toBusiestRate = (unit: 'frames' | 'bytes') =>
        Math.max(...measured.map((participant) => {
            const countedMs = participant.measuredMs + (participant.leftAtMs === undefined ? drainMs : 0);
            return sumFrames([participant], () => true, unit) / countedMs * 1_000;
        }));
    const sum = (field: 'signatures' | 'verifications' | 'lostFrames') =>
        participants.reduce((total, participant) => total + participant[field], 0);
    return {
        dataFramesPerMessage: toHundredths(sumFrames(participants, isDataType, 'frames') / messages),
        ackFramesPerMessage: toHundredths(sumFrames(participants, isAckType, 'frames') / messages),
        bytesPerMessage: Math.round(
            sumFrames(participants, (typeId) => isDataType(typeId) || isAckType(typeId), 'bytes') / messages
        ),
        busiestPageFramesPerSecond: toHundredths(toBusiestRate('frames')),
        busiestPageBytesPerSecond: Math.round(toBusiestRate('bytes')),
        webSocket: computeWebSocketFigures(participants, messages),
        cpuShareMean: toHundredths(cpuShares.reduce((total, share) => total + share, 0) / cpuShares.length),
        cpuShareMax: toHundredths(Math.max(...cpuShares)),
        signaturesPerMessage: toHundredths(sum('signatures') / messages),
        verificationsPerMessage: toHundredths(sum('verifications') / messages),
        lostFrames: sum('lostFrames'),
        cache: sumCacheCounts(participants, messages),
        resends: participants.reduce((total, { resends }) => total + resends.length, 0),
        longestLedgerDelayMs: Math.max(...participants.map(({ longestLedgerDelayMs }) => longestLedgerDelayMs))
    };
}

export function toHundredths(value: number): number {
    return Math.round(value * 100) / 100;
}

function computeWebSocketFigures(
    participants: readonly EdgeTrialParticipant[],
    messages: number
): EdgeTrialLoadFigures['webSocket'] {
    const counts = participants.flatMap(({ webSocket }) => webSocket ?? []);
    return counts.length === 0 ? undefined : {
        sent: toWebSocketFigures(counts.map(({ sent }) => sent), messages),
        received: toWebSocketFigures(counts.map(({ received }) => received), messages)
    };
}

function toWebSocketFigures(
    directions: readonly EdgeTrialWebSocketDirection[],
    messages: number
): EdgeTrialWebSocketFigures {
    const sum = (kind: keyof EdgeTrialWebSocketDirection, field: 'frames' | 'bytes') =>
        directions.reduce((total, direction) => total + direction[kind][field], 0);
    return {
        dataFramesPerMessage: toHundredths(sum('data', 'frames') / messages),
        confirmationFramesPerMessage: toHundredths(sum('confirmations', 'frames') / messages),
        bytesPerMessage: Math.round((sum('data', 'bytes') + sum('confirmations', 'bytes')) / messages),
        otherFramesPerMessage: toHundredths(sum('other', 'frames') / messages),
        otherBytesPerMessage: Math.round(sum('other', 'bytes') / messages)
    };
}

function sumCacheCounts(
    participants: readonly EdgeTrialParticipant[],
    messages: number
): EdgeTrialLoadFigures['cache'] {
    const sum = (field: Exclude<keyof EdgeTrialCacheCounts, 'misses'>) =>
        participants.reduce((total, { cache }) => total + cache[field], 0);
    const sumMisses = (reason: keyof EdgeTrialCacheCounts['misses']) =>
        participants.reduce((total, { cache }) => total + cache.misses[reason], 0);
    return {
        gapRequests: sum('gapRequests'),
        newNeighbourRequests: sum('newNeighbourRequests'),
        misses: {
            'nothing-missing': sumMisses('nothing-missing'),
            'not-held': sumMisses('not-held'),
            'held-for-others': sumMisses('held-for-others')
        },
        lentFrames: sum('lentFrames'),
        doubleRepairs: sum('doubleRepairs'),
        peakBytesOfOnePage: Math.max(...participants.map(({ cache }) => cache.peakBytes)),
        bytesPerMessage: Math.round(sumFrames(participants, isCacheType, 'bytes') / messages)
    };
}

function sumFrames(
    participants: readonly EdgeTrialParticipant[],
    isCounted: (typeId: string) => boolean,
    field: 'frames' | 'bytes'
): number {
    return participants.flatMap(({ sentFrames }) => Object.entries(sentFrames))
        .reduce((sum, [typeId, count]) => sum + (isCounted(typeId) ? count[field] : 0), 0);
}

export function isDataType(typeId: string): boolean {
    return typeId === EDGE_TRIAL_DATA_TYPE_ID || EDGE_DELIVERY_COPY_TYPE_IDS.includes(typeId);
}

export function isAckType(typeId: string): boolean {
    return typeId === EDGE_TRIAL_CONFIRMATION_TYPE_ID || EDGE_DELIVERY_CONFIRMATION_TYPE_IDS.includes(typeId) ||
        CONTROL_ACK_TYPE.test(typeId);
}

function isCacheType(typeId: string): boolean {
    return typeId === EDGE_TRIAL_CACHED_TYPE_ID || typeId === EDGE_TRIAL_CACHE_REQUEST_TYPE_ID;
}
