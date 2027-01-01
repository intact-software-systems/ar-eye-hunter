import type { EdgeTrialFrameCount } from '../edge-trial-contract.ts';
import { isAckType, isDataType } from './compute-edge-trial-load-figures.ts';
import type { EdgeTrialParticipant } from './run-edge-trial.ts';

export interface PageLoad {
    readonly name: string;
    /** Messages that any page sent while this one was in the room. */
    readonly messagesSeen: number;
    readonly dataBytes: number;
    readonly dataFrames: number;
    /** Of confirmations, those of today's receipts and of the two ends alike. */
    readonly ackBytes: number;
    readonly frames: number;
    /** Of one processor, the page's main thread alone. */
    readonly processorShare: number;
}

export interface BusiestPage extends PageLoad {
    readonly bytesPerMessage: number;
}

export function toPageLoads(participants: readonly EdgeTrialParticipant[]): readonly PageLoad[] {
    const sentAtMs = participants.flatMap(({ sends }) => sends).filter(({ audience }) => audience.length > 0)
        .map(({ atMs }) => atMs);
    return participants.map(({ name, joinedAtMs, leftAtMs = Infinity, sentFrames, taskMs, measuredMs }) => {
        const counts = Object.entries(sentFrames);
        const data = counts.filter(([typeId]) => isDataType(typeId)).map(([, count]) => count);
        const acks = counts.filter(([typeId]) => isAckType(typeId)).map(([, count]) => count);
        return {
            name,
            messagesSeen: sentAtMs.filter((atMs) => atMs >= joinedAtMs && atMs < leftAtMs).length,
            dataBytes: sumOf(data, 'bytes'),
            dataFrames: sumOf(data, 'frames'),
            ackBytes: sumOf(acks, 'bytes'),
            frames: sumOf(data, 'frames') + sumOf(acks, 'frames'),
            processorShare: taskMs / measuredMs
        };
    });
}

/** The page with the most data and confirmation bytes for a message it was there for. One that saw few says little. */
export function computeBusiestPage(loads: readonly PageLoad[], messages: number): BusiestPage {
    return loads.filter(({ messagesSeen }) => messagesSeen >= messages / 2)
        .map((load) => ({ ...load, bytesPerMessage: (load.dataBytes + load.ackBytes) / load.messagesSeen }))
        .reduce((left, right) => right.bytesPerMessage > left.bytesPerMessage ? right : left);
}

function sumOf(counts: readonly EdgeTrialFrameCount[], field: keyof EdgeTrialFrameCount): number {
    return counts.reduce((total, count) => total + count[field], 0);
}
