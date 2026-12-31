import { cpus } from 'node:os';

import type { ProcessorLoad } from './machine-run.ts';

const SAMPLE_EVERY_MS = 5_000;

/** Measures how busy this machine's processors are from now until the answered function is called. */
export function measureProcessorLoad(): () => ProcessorLoad {
    const first = readProcessorTimes();
    let last = first;
    let highestBusyShare = 0;
    function sample() {
        const now = readProcessorTimes();
        highestBusyShare = Math.max(highestBusyShare, computeBusyShare(last, now));
        last = now;
    }
    const timer = setInterval(sample, SAMPLE_EVERY_MS);
    return () => {
        clearInterval(timer);
        sample();
        return { processors: cpus().length, averageBusyShare: computeBusyShare(first, last), highestBusyShare };
    };
}

interface ProcessorTimes {
    readonly idleMs: number;
    readonly totalMs: number;
}

function readProcessorTimes(): ProcessorTimes {
    const times = cpus().map((processor) => processor.times);
    return {
        idleMs: times.reduce((sum, { idle }) => sum + idle, 0),
        totalMs: times.reduce((sum, { user, nice, sys, idle, irq }) => sum + user + nice + sys + idle + irq, 0)
    };
}

function computeBusyShare(from: ProcessorTimes, to: ProcessorTimes): number {
    const totalMs = to.totalMs - from.totalMs;
    return totalMs === 0 ? 0 : 1 - (to.idleMs - from.idleMs) / totalMs;
}
