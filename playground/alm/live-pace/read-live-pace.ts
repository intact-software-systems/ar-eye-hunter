import { readFileSync } from 'node:fs';

import type { Kind } from './page.ts';
import type { TrialRun } from './run-live-pace.ts';

/**
 * Figures of one run file. The age of a receiver's newest value is read every 20 ms: now less the time at which its
 * sender offered the newest value the receiver's application was handed. Usage: tsx read-live-pace.ts <file>...
 */
const STEP_MS = 20;
/** A receiver that hears nothing has a figure too. */
const AGE_CAP_MS = 5_000;
export const AGES_MS = [250, 300, 400, 500, 750, 1_000] as const;

type Row = [Kind, number, number, number, number];
type Arrival = [Kind, string, number, number, number, string];

interface PageLog {
    readonly sends: readonly Row[];
    readonly arrivals: readonly Arrival[];
    readonly liveOut: readonly [number, number, string, string][];
    readonly states: readonly [string, string, number][];
    readonly seconds: readonly [number, number, number[], number, readonly string[], string[]][];
    readonly lifecycle: readonly [number, string, string][];
}

interface TrialFile {
    readonly run: TrialRun;
    readonly names: readonly string[];
    readonly sessionIds: readonly string[];
    readonly readyPeers: readonly number[];
    readonly startAt: number;
    readonly badStartedAt: number;
    readonly badEndedAt: number;
    readonly endAt: number;
    readonly logs: readonly PageLog[];
    readonly bytes: readonly { up: number; down: number; }[];
    readonly processorBusy: readonly [number, number][];
}

export interface AgeFigures {
    /** The share of the time in which the newest value was younger than each age of AGES_MS. */
    readonly younger: Readonly<Record<number, number>>;
    readonly meanMs: number;
    readonly p95Ms: number;
}

export function readTrialFile(file: string): TrialFile {
    return JSON.parse(readFileSync(file, 'utf8')) as TrialFile;
}

export function readAges(trial: TrialFile, sender: number, receiver: number, fromMs: number, toMs: number): AgeFigures {
    const kept = trial.logs[receiver]!.arrivals
        .filter(([kind, from]) => kind === 'live' && from === trial.names[sender])
        .map(([, , , sentAt, arrivedAt]) => ({ sentAt, arrivedAt }))
        .toSorted((left, right) => left.arrivedAt - right.arrivedAt);
    const ages: number[] = [];
    let index = 0;
    let newestSentAt = Number.NEGATIVE_INFINITY;
    for (let now = fromMs; now < toMs; now += STEP_MS) {
        while (index < kept.length && kept[index]!.arrivedAt <= now) {
            newestSentAt = Math.max(newestSentAt, kept[index]!.sentAt);
            index += 1;
        }
        ages.push(Math.min(AGE_CAP_MS, now - newestSentAt));
    }
    return toAgeFigures(ages);
}

function toAgeFigures(ages: readonly number[]): AgeFigures {
    const sorted = ages.toSorted((left, right) => left - right);
    return {
        younger: Object.fromEntries(AGES_MS.map((age) => [age, ages.filter((one) => one < age).length / ages.length])),
        meanMs: ages.reduce((sum, one) => sum + one, 0) / ages.length,
        p95Ms: sorted[Math.floor(sorted.length * 0.95)] ?? Number.NaN
    };
}

export interface PairFigures extends AgeFigures {
    readonly sender: number;
    readonly receiver: number;
}

export function readPairs(trial: TrialFile, fromMs: number, toMs: number): readonly PairFigures[] {
    return trial.run.senders.flatMap((sender) =>
        trial.names.flatMap((_, receiver) =>
            receiver === sender ? [] : [{ sender, receiver, ...readAges(trial, sender, receiver, fromMs, toMs) }]
        )
    );
}

/** The share of the copies of one kind due in the window that reached each receiver within the lifetime. */
export function readInTime(trial: TrialFile, kind: Kind, lifetimeMs: number, fromMs: number, toMs: number) {
    const arrivedAt = new Map<string, number>();
    trial.logs.forEach((log, receiver) =>
        log.arrivals.forEach(([one, from, seq, , at]) => {
            const key = `${one}/${from}/${seq}/${receiver}`;
            arrivedAt.set(key, Math.min(at, arrivedAt.get(key) ?? Infinity));
        })
    );
    let due = 0;
    let inTime = 0;
    trial.run.senders.forEach((sender) =>
        trial.logs[sender]!.sends.filter(([one, , at]) => one === kind && at >= fromMs && at < toMs).forEach((
            [, seq, at]
        ) => trial.names.forEach((_, receiver) => {
            if (receiver !== sender) {
                due += 1;
                inTime +=
                    (arrivedAt.get(`${kind}/${trial.names[sender]}/${seq}/${receiver}`) ?? Infinity) - at <= lifetimeMs
                        ? 1
                        : 0;
            }
        }))
    );
    return { due, inTime: inTime / due };
}

if (import.meta.main) {
    const percent = (value: number) => `${(value * 100).toFixed(0)}`.padStart(3);
    for (const file of process.argv.slice(2)) {
        const trial = readTrialFile(file);
        const { badStartedAt, badEndedAt, startAt } = trial;
        const busy = trial.processorBusy.filter(([at]) => at >= startAt && at < badEndedAt).map(([, share]) => share);
        console.log(
            `\n${trial.run.label} [${trial.run.carrier}] peers ${trial.readyPeers} cpu mean ${
                percent(busy.reduce((a, b) => a + b, 0) / busy.length)
            }% max ${percent(Math.max(...busy))}%`
        );
        for (
            const [phase, from, to] of [['settled', startAt + 5000, badStartedAt], ['bad', badStartedAt, badEndedAt], [
                'after',
                badEndedAt,
                trial.endAt
            ]] as const
        ) {
            for (const pair of readPairs(trial, from, to)) {
                console.log(
                    `  ${phase.padEnd(7)} ${pair.sender}>${pair.receiver} younger than ${
                        AGES_MS.map((age) => `${age}: ${percent(pair.younger[age]!)}`).join('  ')
                    } | mean ${pair.meanMs.toFixed(0)} p95 ${pair.p95Ms}`
                );
            }
        }
        const seconds = (badEndedAt - badStartedAt) / 1000;
        for (const sender of trial.run.senders) {
            const log = trial.logs[sender]!;
            const out = log.liveOut.filter(([at]) => at >= badStartedAt && at < badEndedAt);
            const seqs = new Set(out.map(([, seq]) => seq)).size;
            const states: Record<string, number> = {};
            log.sends.filter(([kind, , at]) => kind === 'live' && at >= badStartedAt && at < badEndedAt).forEach(
                ([, , , , handle]) => {
                    const key = handle < 0 ? 'none' : log.states[handle]![0];
                    states[key] = (states[key] ?? 0) + 1;
                }
            );
            const unsent = log.seconds.filter(([at]) => at >= badStartedAt && at < badEndedAt);
            console.log(
                `  p${sender}: live values out ${(seqs / seconds).toFixed(1)}/s copies ws ${
                    out.filter(([, , c]) => c === 'ws').length
                } rtc ${out.filter(([, , c]) => c === 'rtc').length} up ${
                    (trial.bytes[sender]!.up / seconds / 1000).toFixed(1)
                } kB/s; ${JSON.stringify(states)}; unsent KiB rtc ${
                    unsent.map(([, , rtc]) => Math.round(Math.max(0, ...rtc) / 1024)).join(' ')
                } ws ${Math.max(0, ...unsent.map(([, ws]) => ws / 1024)).toFixed(0)}`
            );
        }
        const command = readInTime(trial, 'command', 30_000, badStartedAt, badEndedAt);
        const notification = readInTime(trial, 'notification', 30_000, badStartedAt, badEndedAt);
        console.log(
            `  command in time ${percent(command.inTime)}% of ${command.due}, notification ${
                percent(notification.inTime)
            }% of ${notification.due}`
        );
    }
}
