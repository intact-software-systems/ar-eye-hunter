import { existsSync, readFileSync } from 'node:fs';

import type { RoomLayout } from './room-layout.ts';

/**
 * Compares the runs of two builds in rooms of one form, block by block, by `../second-trial-rules.md`.
 * Usage: tsx compare-rooms.ts <folder with A/<block>.json and B/<block>.json> <first block> <last block> <pairs to judge>
 */
const LIFETIME_MS: Readonly<Record<string, number>> = { live: 1000, command: 30_000, ordered: 30_000 };
/** A connection that is back needs this long before the server's list, read once a second, shows it. */
const LISTED_AGAIN_MS = 2000;
/** The two-sided 95 % point of Student's distribution, by the degrees of freedom. */
const T_95 = [
    12.706,
    4.303,
    3.182,
    2.776,
    2.571,
    2.447,
    2.365,
    2.306,
    2.262,
    2.228,
    2.201,
    2.179,
    2.160,
    2.145,
    2.131,
    2.120,
    2.110,
    2.101,
    2.093
];
/** The same for a number that is judged at several places, with 5 % shared out over them: by the pairs, then the places. */
const T_SHARED: Readonly<Record<string, number>> = { '10/4': 3.111, '10/5': 3.250, '14/4': 2.896, '14/5': 3.012 };

type Send = [kind: string, seq: number, due: number, at: number, handle: number];
type Figures = Readonly<Record<string, number>>;

/** A room whose layout could not be read this often may have changed unseen. */
const MOST_UNREAD_LAYOUTS = 10;

const [folder, first, last, asked] = process.argv.slice(2);
const pairs: { block: number; a: Figures; b: Figures; }[] = [];
for (let block = Number(first); block <= Number(last); block += 1) {
    const files = ['A', 'B'].map((build) => `${folder}/${build}/${block}.json`);
    const missing = files.filter((file) => !existsSync(file));
    if (missing.length > 0) {
        console.log(`MISSING: ${missing.join(' ')}`);
        continue;
    }
    const [a, b] = files.map((file) => readFigures(JSON.parse(readFileSync(file, 'utf8'))));
    pairs.push({ block, a: a!, b: b! });
}
const isSpoiled = (figures: Figures) =>
    figures['layout changes']! > 0 || figures['layouts not read']! > MOST_UNREAD_LAYOUTS;
const spoiled = pairs.filter(({ a, b }) => isSpoiled(a) || isSpoiled(b));
const kept = pairs.filter((pair) => !spoiled.includes(pair)).slice(0, Number(asked));
console.log(`JUDGED: ${kept.length} of ${asked} pairs, blocks ${kept.map(({ block }) => block).join(' ')}`);
printFigures(kept);
if (spoiled.length > 0) {
    console.log(`\nSPOILED: blocks ${spoiled.map(({ block }) => block).join(' ')}; every block with them:`);
    printFigures(pairs);
}

function printFigures(compared: typeof pairs): void {
    for (const name of Object.keys(compared[0]?.a ?? {})) {
        console.log(toLine(name, compared.map(({ a }) => a[name]!), compared.map(({ b }) => b[name]!)));
    }
}

function toLine(name: string, a: readonly number[], b: readonly number[]): string {
    const count = a.length;
    const differences = a.map((value, index) => b[index]! - value);
    const mean = toMean(differences);
    const error = Math.sqrt(differences.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (count - 1) / count);
    const round = (value: number) => (Math.round(value * 100) / 100).toString();
    const toInterval = (factor: number) =>
        `[${round(mean - factor * error)}, ${round(mean + factor * error)}]${
            Math.abs(mean) > factor * error ? ' CLEAR' : ''
        }`;
    const shared = [4, 5].flatMap((places) => {
        const factor = T_SHARED[`${count}/${places}`];
        return factor === undefined ? [] : [`shared over ${places} ${toInterval(factor)}`];
    });
    const intervals = [toInterval(T_95[count - 2]!), ...shared].join('; ');
    return `${name}: A ${round(toMean(a))} B ${round(toMean(b))} difference ${round(mean)} ${intervals}\n    A ${
        a.map(round).join(' ')
    }\n    B ${b.map(round).join(' ')}`;
}

function toMean(values: readonly number[]): number {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function readFigures(trial: any): Figures {
    const { run, names, logs, badStartedAt, badEndedAt } = trial;
    const lastDeadlineAt = badEndedAt + LIFETIME_MS.command!;
    const figures: Record<string, number> = {
        'layout changes': trial.layouts.slice(1).filter(([at]: [number, RoomLayout]) => at < lastDeadlineAt).length,
        'layouts not read': trial.layoutsNotRead
    };
    const arrivedAt = new Map<string, number>();
    figures['handed over twice'] = 0;
    figures['ordered out of order'] = 0;
    for (const [receiver, log] of logs.entries()) {
        const highest = new Map<string, number>();
        for (const [kind, from, seq, , at] of log.arrivals) {
            const key = `${kind}/${from}/${seq}/${receiver}`;
            figures['handed over twice'] += arrivedAt.has(key) ? 1 : 0;
            arrivedAt.set(key, Math.min(at, arrivedAt.get(key) ?? Infinity));
            if (kind === 'ordered') {
                figures['ordered out of order'] += seq < (highest.get(from) ?? -1) ? 1 : 0;
                highest.set(from, Math.max(seq, highest.get(from) ?? -1));
            }
        }
    }
    const add = (name: string, by: number) => figures[name] = (figures[name] ?? 0) + by;
    const due: Record<string, number> = {};
    const count = (name: string, isTrue: boolean) => {
        add(name, isTrue ? 1 : 0);
        due[name] = (due[name] ?? 0) + 1;
    };
    let arrivedInTime = 0;
    for (const [sender, log] of logs.entries()) {
        for (const [kind, seq, dueAt, at, handle] of log.sends as Send[]) {
            if (dueAt < badStartedAt || dueAt >= badEndedAt) {
                continue;
            }
            const receivers: number[] = names.map((_: string, index: number) => index)
                .filter((index: number) => index !== sender);
            const arrivals = receivers.map((receiver) =>
                arrivedAt.get(`${kind}/${names[sender]}/${seq}/${receiver}`) ?? Infinity
            );
            const isTaken = at > 0 && handle >= 0;
            for (const [index, receiver] of receivers.entries()) {
                const age = arrivals[index]! - dueAt;
                const pair = run.weak.includes(sender) || run.weak.includes(receiver) ? 'weak' : 'healthy';
                const isInTime = age <= LIFETIME_MS[kind]!;
                if (kind === 'live') {
                    count(`% live in time, ${pair} pairs`, isInTime);
                    continue;
                }
                arrivedInTime += isInTime ? 1 : 0;
                add(`${kind} copies missed`, isInTime ? 0 : 1);
                add(`${kind} copies missed, ${pair} pairs`, isInTime ? 0 : 1);
                count(`% ${kind} copies within 5 s`, age <= 5000);
            }
            if (kind === 'live') {
                continue;
            }
            const [state, failure, endedAt] = isTaken ? log.states[handle] : ['refused', 'null', at];
            const failed = JSON.parse(failure);
            const isRefused = !isTaken || failed?.kind === 'unroutable' || failed?.kind === 'refused';
            add(`${kind} refused`, isRefused ? 1 : 0);
            const missed = receivers.filter((_, index) => arrivals[index]! > at + LIFETIME_MS[kind]!);
            const isEveryoneServed = missed.length === 0 && isTaken;
            add(`${kind} told failed or expired though served`, isEveryoneServed && isUndelivered(state) ? 1 : 0);
            const isUnlisted = missed.every((receiver) => wasOffList(trial, receiver, at));
            const isWrong = state === 'acknowledged' && missed.length > 0;
            add(`${kind} acknowledged though missed, player off the list`, isWrong && isUnlisted ? 1 : 0);
            add(`${kind} acknowledged though missed, else`, isWrong && !isUnlisted ? 1 : 0);
            add(`${kind} without a word`, isTaken && endedAt === 0 ? 1 : 0);
        }
    }
    for (const [name, total] of Object.entries(due)) {
        figures[name] = 100 * figures[name]! / total;
    }
    const toWorkMs = (endedAt: number): number =>
        logs.flatMap((log: any) =>
            Object.entries(log.work as Record<string, Record<string, [number, number]>>)
                .filter(([second]) => Number(second) * 1000 >= badStartedAt && Number(second) * 1000 < endedAt)
                .flatMap(([, runs]) => Object.values(runs).map(([, ms]) => ms))
        ).reduce((sum: number, ms: number) => sum + ms, 0);
    const toUpBytes = (bytes: readonly { up: number; }[]) => bytes.reduce((sum, { up }) => sum + up, 0);
    return {
        ...figures,
        // The last copy's time ends 30 s after the bad phase, so the work and bytes it takes are counted until then.
        'outbound work, ms for each copy in time': toWorkMs(lastDeadlineAt) / arrivedInTime,
        'outbound work, ms a second of the bad phase': toWorkMs(badEndedAt) * 1000 / (badEndedAt - badStartedAt),
        'outbound work, ms until the last deadline': toWorkMs(lastDeadlineAt),
        'kB up until the last deadline': toUpBytes(trial.bytesToLastDeadline) / 1000,
        '% processor busy': 100 * trial.processorBusy
    };
}

function isUndelivered(state: string): boolean {
    return state === 'failed' || state === 'expired';
}

/** Whether the server's list lacked the player within 2 s of the send, or the player's connection was away by then. */
function wasOffList(trial: any, player: number, at: number): boolean {
    const isUnlisted = trial.roster.some(([readAt, listed]: [number, readonly string[] | null]) =>
        listed !== null && Math.abs(readAt - at) <= LISTED_AGAIN_MS && !listed.includes(trial.sessionIds[player])
    );
    const changes: [number, string][] = trial.logs[player].lifecycle;
    const isAway = changes.some(([lostAt, kind]) => {
        if (kind !== 'close' && kind !== 'app-away') {
            return false;
        }
        const backAt = changes.find(([backAt, back]) => backAt > lostAt && (back === 'open' || back === 'app-back'));
        return at >= lostAt - LISTED_AGAIN_MS && at <= (backAt?.[0] ?? Infinity) + LISTED_AGAIN_MS;
    });
    return isUnlisted || isAway;
}
