import { readFileSync } from 'node:fs';

import type { Kind } from './page.ts';

/**
 * One line of figures for each run file of `run-room.ts`, all of messages due in the bad phase. A pair is a sender and
 * a receiver: `weak` when one of them has the weak path, `healthy` when neither has.
 * Usage: tsx read-room.ts <run file>...
 */
const LIFETIME_MS: Readonly<Record<Kind, number>> = {
    live: 1000,
    notification: 30_000,
    command: 30_000,
    ordered: 30_000
};
const RECEIPTED: readonly Kind[] = ['command', 'notification', 'ordered'];

for (const file of process.argv.slice(2)) {
    console.log(JSON.stringify(readRoom(file)));
}

function readRoom(file: string) {
    const trial = JSON.parse(readFileSync(file, 'utf8'));
    const { run, names, logs, badStartedAt, badEndedAt } = trial;
    const arrivedAt = new Map<string, number>();
    let handedOverTwice = 0;
    for (const [receiver, log] of logs.entries()) {
        for (const [kind, from, seq, , at] of log.arrivals) {
            const key = `${kind}/${from}/${seq}/${receiver}`;
            handedOverTwice += arrivedAt.has(key) ? 1 : 0;
            arrivedAt.set(key, Math.min(at, arrivedAt.get(key) ?? Infinity));
        }
    }
    const pairs: Record<string, { copies: number; inTime: number; within5s: number; ages: number[]; }> = {};
    const words: Record<string, number> = {};
    const add = (name: string) => words[name] = (words[name] ?? 0) + 1;
    for (const [sender, log] of logs.entries()) {
        for (const [kind, seq, due, at, handle] of log.sends as [Kind, number, number, number, number][]) {
            if (due < badStartedAt || due >= badEndedAt) {
                continue;
            }
            const arrivals: number[] = names.flatMap((_: string, receiver: number) =>
                receiver === sender ? [] : [arrivedAt.get(`${kind}/${names[sender]}/${seq}/${receiver}`) ?? Infinity]
            );
            const receivers = names.map((_: string, index: number) => index).filter((index: number) =>
                index !== sender
            );
            for (const [index, receiver] of receivers.entries()) {
                const isWeak = run.weak.includes(sender) || run.weak.includes(receiver);
                const pair = pairs[`${kind}/${isWeak ? 'weak' : 'healthy'}`] ??= {
                    copies: 0,
                    inTime: 0,
                    within5s: 0,
                    ages: []
                };
                const age = arrivals[index]! - due;
                pair.copies += 1;
                pair.inTime += age <= LIFETIME_MS[kind] ? 1 : 0;
                pair.within5s += age <= 5000 ? 1 : 0;
                pair.ages.push(age);
            }
            if (!RECEIPTED.includes(kind)) {
                continue;
            }
            add(`${kind}:offered`);
            if (at === 0 || handle < 0) {
                add(`${kind}:noHandle`);
                continue;
            }
            const [state] = log.states[handle];
            const deadline = at + LIFETIME_MS[kind];
            const last = Math.max(...arrivals);
            // A message nobody was told the end of ends when it is read; its deadline is then the end.
            const toldAt = log.states[handle][2] || deadline;
            add(`${kind}:${state}`);
            if (log.states[handle][2] === 0) {
                add(`${kind}:endNotTold`);
            }
            if (state === 'acknowledged') {
                if (last > deadline) {
                    add(`${kind}:acknowledgedThoughMissed`);
                }
                continue;
            }
            add(`${kind}:${last <= toldAt ? 'wronglyTold' : last <= deadline ? 'arrivedAfterTold' : 'trulyMissed'}`);
        }
    }
    const badSeconds = (badEndedAt - badStartedAt) / 1000;
    const work = logs.map((log: any) => {
        const seconds = Object.entries(log.work).filter(([second]) =>
            Number(second) * 1000 >= badStartedAt && Number(second) * 1000 < badEndedAt
        ).map(([, runs]) => Object.values(runs as Record<string, [number, number]>));
        const sum = (place: 0 | 1) => seconds.flat().reduce((total, runs) => total + runs[place], 0);
        return { runsASecond: Math.round(sum(0) / badSeconds), busyMsASecond: Math.round(sum(1) / badSeconds) };
    });
    return {
        label: run.label,
        carrier: run.carrier,
        players: run.players,
        readyPeers: trial.readyPeers,
        processorBusy: round(trial.processorBusy),
        pairs: Object.fromEntries(
            Object.entries(pairs).map(([name, { copies, inTime, within5s, ages }]) => [name, {
                copies,
                missed: copies - inTime,
                inTime: round(inTime / copies),
                within5s: round(within5s / copies),
                p50: quantile(ages, 0.5),
                p95: quantile(ages, 0.95)
            }])
        ),
        words: Object.fromEntries(Object.entries(words).sort(([a], [b]) => a.localeCompare(b))),
        handedOverTwice,
        outOfOrder: countOutOfOrder(logs),
        skips: logs.map((log: any) => log.skips.length),
        work,
        upBytesASecond: trial.bytes.map(({ up }: { up: number; }) => Math.round(up / badSeconds)),
        connectionsLost: logs.map((log: any) => log.lifecycle.filter(([, kind]: any) => kind === 'app-away').length),
        errors: logs.flatMap((log: any) => log.errors).slice(0, 3)
    };
}

/** Ordered messages that a page handed to the application after a later one of the same sender. */
function countOutOfOrder(logs: readonly any[]): number {
    return logs.reduce((sum, log) => {
        const highest = new Map<string, number>();
        return sum + log.arrivals.filter(([kind, from, seq]: [Kind, string, number]) => {
            const isLate = kind === 'ordered' && seq < (highest.get(from) ?? -1);
            highest.set(from, kind === 'ordered' ? Math.max(seq, highest.get(from) ?? -1) : highest.get(from) ?? -1);
            return isLate;
        }).length;
    }, 0);
}

function quantile(values: readonly number[], share: number): number | null {
    const value = values.toSorted((a, b) => a - b)[Math.min(values.length - 1, Math.floor(share * values.length))];
    return value === undefined || value === Infinity ? null : Math.round(value);
}

function round(value: number): number {
    return Math.round(value * 1000) / 1000;
}
