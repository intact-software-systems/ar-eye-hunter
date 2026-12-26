import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';

import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';

import { computeEdgeTrialFrameWays, type EdgeTrialFrameWays } from './compute-edge-trial-frame-ways.ts';
import {
    computeEdgeTrialMessageOutcomes,
    type EdgeTrialMessageOutcome
} from './compute-edge-trial-message-outcomes.ts';
import { computeEdgeTrialRepairs, type EdgeTrialRepair } from './compute-edge-trial-repairs.ts';
import type { EdgeTrialRun } from './run-edge-trial.ts';

const EXAMPLES = 6;

/** Prints how one stored run's messages went and who repaired them: `trace-edge-trial-repairs.ts <run.json>...` */
for (const path of process.argv.slice(2)) {
    const run: EdgeTrialRun = JSON.parse(await readFile(path, 'utf8'));
    console.log(`\n${basename(path)}`);
    toTraceLines(run).forEach((line) => console.log(line));
}

function toTraceLines(run: EdgeTrialRun): readonly string[] {
    const outcomes = computeEdgeTrialMessageOutcomes(run);
    const ways = computeEdgeTrialFrameWays(run.participants);
    const { repairs, resendsOwed, hopFrames, hopFramesLost, hopDelaysMs } = computeEdgeTrialRepairs(run);
    const acknowledgedAfterMs = run.participants.flatMap(({ sends }) => sends)
        .filter(({ state }) => state === 'acknowledged')
        .map(({ atMs, endedAtMs }) => endedAtMs! - atMs);
    return [
        `hop frames ${hopFrames}, lost ${hopFramesLost}, delay ${toPercentiles(hopDelaysMs)}`,
        `acknowledged after ${toPercentiles(acknowledgedAfterMs)}`,
        `peer round trip ${toPercentiles(run.participants.flatMap(({ network }) => network.peerRoundTripsMs))}`,
        `server round trip ${toPercentiles(run.participants.flatMap(({ network }) => network.serverRoundTripsMs))}`,
        `resends owed ${JSON.stringify(resendsOwed)}`,
        ...toLinesByHops(outcomes, ways, repairs),
        ...Object.entries(Object.groupBy(repairs, ({ way, firstCopy }) => `${way}, first copy ${firstCopy}`))
            .map(([cause, some]) =>
                `${some!.length} by ${cause}: ${toPercentiles(some!.map(({ arrivedAfterMs }) => arrivedAfterMs))}`
            ),
        ...repairs.slice(0, EXAMPLES).flatMap((repair) => toExampleLines(repair, run, ways))
    ];
}

function toLinesByHops(
    outcomes: readonly EdgeTrialMessageOutcome[],
    ways: EdgeTrialFrameWays,
    repairs: readonly EdgeTrialRepair[]
): readonly string[] {
    const pairs = outcomes.flatMap(({ senderId, sentAtMs, pairOutcomes }) =>
        pairOutcomes.map(({ recipientId, arrival }) => ({
            hops: ways.resolveHopCount(senderId, recipientId, sentAtMs),
            arrival
        }))
    );
    return Object.entries(Object.groupBy(pairs, ({ hops }) => `${hops ?? 'unknown'}`)).map(([hops, some]) => {
        const repaired = repairs.filter((repair) => `${repair.hops ?? 'unknown'}` === hops);
        const missed = some!.filter(({ arrival }) => arrival === undefined).length;
        return `${hops} hops: ${some!.length} pairs, ${missed} missed, ` +
            `${repaired.filter(({ way }) => way === 'resend').length} by a resend, ` +
            `${repaired.filter(({ way }) => way === 'cache').length} by a cache, ` +
            toPercentiles(some!.flatMap(({ arrival }) => arrival?.afterMs ?? []));
    });
}

function toExampleLines(repair: EdgeTrialRepair, run: EdgeTrialRun, ways: EdgeTrialFrameWays): readonly string[] {
    const nameBySession = new Map(run.participants.map(({ sessionId, name }) => [sessionId, name]));
    const sentAtMs = run.participants.flatMap(({ sends }) => sends).find(({ key }) => key === repair.key)!.atMs;
    const hops = ways.hops.filter(({ keys }) => keys.includes(repair.key))
        .toSorted((left, right) => left.sentAtMs - right.sentAtMs)
        .map(({ frameId, from, to, sentAtMs: hopSentAtMs, arrivedAtMs }) =>
            `    ${frameId.slice(0, 4)} ${nameBySession.get(from)}>${nameBySession.get(to) ?? '?'} ` +
            `${hopSentAtMs - sentAtMs} -> ${arrivedAtMs === undefined ? 'lost' : arrivedAtMs - sentAtMs}`
        );
    return [
        `  ${repair.key} to ${nameBySession.get(repair.recipientId)}, ${repair.hops} hops: by ${repair.way} after ` +
        `${repair.arrivedAfterMs} ms, first copy ${repair.firstCopy}`,
        ...hops
    ];
}

function toPercentiles(valuesMs: readonly number[]): string {
    const [median, p95, p99, slowest] = [0.5, 0.95, 0.99, 1].map((share) => computeNearestRank(valuesMs, share));
    return valuesMs.length === 0
        ? 'none'
        : `p50 ${median!.toFixed()}, p95 ${p95!.toFixed()}, p99 ${p99!.toFixed()}, max ${slowest!.toFixed()} ms`;
}
