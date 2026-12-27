import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';

import {
    computeEdgeTrialServerWork,
    toEdgeTrialServerTimingRows,
    type EdgeTrialServerWork
} from './compute-edge-trial-server-waits.ts';
import type { EdgeTrialRun, EdgeTrialSlowPage } from './run-edge-trial.ts';

/**
 * Lists each run with a slowed page, by round: `compare-edge-trial-slow-page.ts <directory>...`. Pairs are those of the
 * other pages that were there from the start, so the slow page's own lateness is not counted.
 */
const LATE_MS = 3_000;
const NEVER_MS = Number.POSITIVE_INFINITY;

interface Stretch {
    readonly fromMs: number;
    readonly untilMs: number;
}

for (const directory of process.argv.slice(2)) {
    for (const name of (await readdir(directory)).filter((each) => each.endsWith('.json')).sort()) {
        const run: EdgeTrialRun = JSON.parse(await readFile(join(directory, name), 'utf8'));
        if (run.slowPage !== undefined) {
            const log = await readFile(join(directory, name.replace(/json$/, 'api.log')), 'utf8');
            writeRun(`${basename(directory)} ${run.input.seed} ${run.input.arm}`, { run, slowPage: run.slowPage, log });
        }
    }
}

function writeRun(
    title: string,
    { run, slowPage, log }: { readonly run: EdgeTrialRun; readonly slowPage: EdgeTrialSlowPage; readonly log: string; }
): void {
    const { startedAtMs, stoppedAtMs, server } = run;
    const { slowedAtMs, freedAtMs } = slowPage;
    const rows = toEdgeTrialServerTimingRows(log);
    const stretches: Readonly<Record<string, Stretch>> = {
        before: { fromMs: startedAtMs, untilMs: slowedAtMs },
        slow: { fromMs: slowedAtMs, untilMs: freedAtMs },
        after: { fromMs: freedAtMs, untilMs: stoppedAtMs }
    };
    const seconds = Math.round((freedAtMs - slowedAtMs) / 1_000);
    console.log(
        `\n${title}: ${slowPage.name}, ${slowPage.linksBefore[slowPage.name]!.length} links, on the way of ${
            toPercent(slowPage.shareOfPairs)
        } of the others' pairs, slow for ${seconds} s; host ${toPercent(run.hostBusyShare)} busy; ${toNewcomer(run)}`
    );
    for (const [name, stretch] of Object.entries(stretches)) {
        const work = computeEdgeTrialServerWork({ rows, cpuSamples: server?.samples ?? [], ...stretch });
        console.log(`  ${name.padEnd(6)} ${toPairs(run, slowPage, stretch)}; ${toServer(work)}`);
    }
}

function toPairs(run: EdgeTrialRun, slowPage: EdgeTrialSlowPage, { fromMs, untilMs }: Stretch): string {
    const others = run.participants.filter(({ name, joinedAtMs }) =>
        name !== slowPage.name && joinedAtMs < run.startedAtMs
    );
    const inside = (atMs: number) => atMs >= fromMs && atMs < untilMs;
    const delays = others.flatMap((sender) =>
        sender.sends.filter(({ atMs }) => inside(atMs)).flatMap(({ key, atMs }) =>
            others.filter((recipient) => recipient !== sender).map(({ receipts }) =>
                (receipts.find((receipt) => receipt.key === key)?.atMs ?? NEVER_MS) - atMs
            )
        )
    );
    const handedOver =
        run.participants.flatMap(({ sends }) => sends).filter((send) =>
            send.handedOver !== undefined && inside(send.handedOver.atMs)
        ).length;
    const late = delays.filter((delayMs) => delayMs > LATE_MS).length;
    const never = delays.filter((delayMs) => delayMs === NEVER_MS).length;
    return `pairs ${delays.length}, median ${computeNearestRank(delays, 0.5)} ms, late ${late} (${
        toPercent(late / delays.length)
    }), never ${never}; handed over ${handedOver}`;
}

function toServer({ signalWaitsMs, threadHoldUpsMs, otherDispatches, cpuShare }: EdgeTrialServerWork): string {
    const waits = signalWaitsMs.length === 0
        ? 'no signalling'
        : `${signalWaitsMs.length} signals waited ${computeNearestRank(signalWaitsMs, 0.5)}, at most ${
            Math.max(...signalWaitsMs)
        } ms`;
    return `server ${cpuShare === undefined ? '-' : toPercent(cpuShare)} CPU, thread held up at most ${
        Math.max(0, ...threadHoldUpsMs)
    } ms, ${otherDispatches} other messages, ${waits}`;
}

/** How long the page that joined half-way was without its first message over RTC. */
function toNewcomer({ participants, startedAtMs }: EdgeTrialRun): string {
    const newcomer = participants.find(({ joinedAtMs }) => joinedAtMs > startedAtMs);
    const first = newcomer?.receipts.find(({ way }) => way === 'rtc');
    return newcomer === undefined
        ? 'the newcomer did not get in'
        : first === undefined
        ? 'the newcomer never got a message over RTC'
        : `first message over RTC ${
            ((first.atMs - newcomer.joinedAtMs) / 1_000).toFixed(1)
        } s after the newcomer joined`;
}

function toPercent(share: number): string {
    return `${(share * 100).toFixed(0)} %`;
}
