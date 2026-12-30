import { readFileSync } from 'node:fs';

import type { Kind } from './page.ts';

/** Prints one line of figures for each run file it is given; every figure is of the bad phase unless named otherwise. */
type Direction = 'out' | 'in' | 'good';
const LIFETIME_MS: Record<Kind, number> = { live: 1000, notification: 30_000, command: 30_000 };
const KINDS: readonly Kind[] = ['live', 'notification', 'command'];

export function readTrial(file: string) {
    const trial = JSON.parse(readFileSync(file, 'utf8'));
    const { run, names, sessionIds, logs, badStartedAt, badEndedAt } = trial;
    const inBad = (at: number) => at >= badStartedAt && at < badEndedAt;
    const arrivedAt = new Map<string, number>();
    let copiesTwice = 0;
    for (const [receiver, log] of logs.entries()) {
        for (const [kind, from, seq, , at] of log.arrivals) {
            const key = `${kind}/${from}/${seq}/${receiver}`;
            copiesTwice += arrivedAt.has(key) ? 1 : 0;
            arrivedAt.set(key, Math.min(at, arrivedAt.get(key) ?? Infinity));
        }
    }
    const cells: Record<string, { due: number; onTime: number; ages: number[]; }> = {};
    const states: Record<string, number> = {};
    let endedWronglyFailed = 0;
    let commandsOffered = 0;
    for (const [sender, log] of logs.entries()) {
        for (const [kind, seq, due, at, handle] of log.sends as [Kind, number, number, number, number][]) {
            if (!inBad(due)) {
                continue;
            }
            const receivers = names.map((_: string, index: number) => index).filter((index: number) =>
                index !== sender
            );
            const reached = receivers.map((receiver: number) =>
                arrivedAt.get(`${kind}/${names[sender]}/${seq}/${receiver}`)
            );
            for (const [index, receiver] of receivers.entries()) {
                const direction: Direction = run.weak.includes(sender)
                    ? 'out'
                    : run.weak.includes(receiver)
                    ? 'in'
                    : 'good';
                const cell = cells[`${kind}/${direction}`] ??= { due: 0, onTime: 0, ages: [] };
                const age = reached[index] === undefined ? Infinity : reached[index] - due;
                cell.due += 1;
                cell.onTime += age <= LIFETIME_MS[kind] ? 1 : 0;
                cell.ages.push(age);
            }
            const state = at === 0 ? 'not-offered' : handle < 0 ? 'no-handle' : log.states[handle][0];
            const failure = handle < 0 ? null : JSON.parse(log.states[handle][1]);
            const reason = failure === null ? '' : `:${failure.reason ?? failure.kind}`;
            if (run.weak.includes(sender)) {
                states[`${kind}/${state}${reason}`] = (states[`${kind}/${state}${reason}`] ?? 0) + 1;
            }
            if (kind === 'command') {
                commandsOffered += 1;
                endedWronglyFailed +=
                    ['failed', 'expired', 'rejected'].includes(state) && reached.every((one: number | undefined) =>
                            one !== undefined
                        )
                        ? 1
                        : 0;
            }
        }
    }
    const floor = logs.map((log: any, player: number) => {
        const listed = trial.roster.filter(([at, ids]: any) => inBad(at) && ids !== null);
        const events = log.lifecycle.filter(([at]: any) => inBad(at));
        let awayMs = 0;
        let awaySince: number | undefined;
        for (const [at, kind] of log.lifecycle) {
            if (kind === 'app-away') {
                awaySince ??= at;
            }
            if (kind === 'app-back' && awaySince !== undefined) {
                awayMs += Math.max(0, Math.min(at, badEndedAt) - Math.max(awaySince, badStartedAt));
                awaySince = undefined;
            }
        }
        if (awaySince !== undefined) {
            awayMs += Math.max(0, badEndedAt - Math.max(awaySince, badStartedAt));
        }
        const seconds = log.seconds.filter(([at]: any) => inBad(at));
        return {
            weak: run.weak.includes(player),
            connectionsLost: events.filter(([, kind]: any) => kind === 'app-away').length,
            socketsLost: events.filter(([, kind]: any) => kind === 'close' || kind === 'closed').length,
            reasons: [
                ...new Set(
                    events.filter(([, kind]: any) => kind === 'disconnected').map(([, , reason]: any) =>
                        reason.slice(0, 70)
                    )
                )
            ],
            awaySeconds: Math.round(awayMs / 1000),
            listedReadings: listed.length,
            unlistedSeconds: listed.filter(([, ids]: any) => !ids.includes(sessionIds[player])).length,
            missingPeerSeconds: seconds.filter(([, , , ready]: any) =>
                ready < names.length - 1 && names.length <= 4
            ).length,
            clockFailures: log.clockFailures.filter(([at]: any) => inBad(at)).length,
            wsUnsentKiB: toMedian(seconds.map(([, unsent]: any) => Math.max(0, unsent) / 1024)),
            rtcUnsentKiB: toMedian(seconds.map(([, , unsent]: any) => Math.max(0, ...unsent) / 1024)),
            backAfterMs: awayMs > 0 && awaySince !== undefined ? 'still away' : 0
        };
    });
    const goodAgain = new Map<number, { copies: number; late: number; }>();
    for (const [sender, log] of logs.entries()) {
        for (const [kind, seq, due] of log.sends) {
            for (const receiver of names.keys()) {
                const touchesWeak = run.weak.includes(sender) || run.weak.includes(receiver);
                if (receiver === sender || due < badEndedAt || !touchesWeak || kind === 'notification') {
                    continue;
                }
                const slot = Math.floor((due - badEndedAt) / 1000);
                const age = (arrivedAt.get(`${kind}/${names[sender]}/${seq}/${receiver}`) ?? Infinity) - due;
                const count = goodAgain.get(slot) ?? { copies: 0, late: 0 };
                goodAgain.set(slot, { copies: count.copies + 1, late: count.late + (age > 1000 ? 1 : 0) });
            }
        }
    }
    // The first second after which at most one copy in twenty of every later second is late or missing.
    const lastBadSlot = Math.max(
        -1,
        ...[...goodAgain].filter(([, { copies, late }]) => late > copies / 20).map(([slot]) => slot)
    );
    const badSeconds = (badEndedAt - badStartedAt) / 1000;
    return {
        label: run.label,
        carrier: run.carrier,
        badSeconds: Math.round(badSeconds),
        delivery: Object.fromEntries(
            Object.entries(cells).map(([name, { due, onTime, ages }]) => [name, {
                due,
                onTime: onTime / due,
                p50: toQuantile(ages, 0.5),
                p95: toQuantile(ages, 0.95)
            }])
        ),
        floor,
        states,
        endedWronglyFailed,
        commandsOffered,
        copiesTwice,
        uplinkUsed: run.weak.map((player: number) => trial.bytes[player].up / badSeconds / run.bytesPerSecond),
        downlinkUsed: run.weak.map((player: number) => trial.bytes[player].down / badSeconds / run.bytesPerSecond),
        goodAgainAfterS: lastBadSlot + 1,
        liveOffered:
            logs.flatMap((log: any) => log.sends).filter(([kind, , due, at]: any) =>
                kind === 'live' && at > 0 && inBad(due)
            ).length,
        liveRefused: logs.reduce(
            (sum: number, log: any) =>
                sum +
                log.sends.filter(([kind, , due, at, handle]: any) =>
                    kind === 'live' && at > 0 && inBad(due) && handle >= 0 && log.states[handle][0] === 'rejected'
                ).length,
            0
        ),
        processorBusy: trial.processorBusy
    };
}

export function toQuantile(values: readonly number[], share: number): number {
    const sorted = values.toSorted((left, right) => left - right);
    return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? NaN;
}

function toMedian(values: readonly number[]): number {
    return Math.round(toQuantile(values, 0.5));
}

if (import.meta.main) {
    const percent = (value: number | undefined) => value === undefined ? '-' : `${Math.round(value * 100)}`;
    for (const file of process.argv.slice(2)) {
        const read = readTrial(file);
        console.log(
            `\n${read.label} [${read.carrier}] cpu ${percent(read.processorBusy)}% up ${
                read.uplinkUsed.map(percent)
            }% down ${
                read.downlinkUsed.map(percent)
            }% twice ${read.copiesTwice} wrongly failed ${read.endedWronglyFailed}/${read.commandsOffered}`
        );
        for (const direction of ['out', 'in', 'good']) {
            const cells = KINDS.map((kind) => {
                const cell = read.delivery[`${kind}/${direction}`];
                return cell === undefined
                    ? ''
                    : `${kind} ${percent(cell.onTime)}% p50 ${Math.round(cell.p50)} p95 ${Math.round(cell.p95)}`;
            });
            console.log(`  ${direction}: ${cells.join(' | ')}`);
        }
        for (const [player, floor] of read.floor.entries()) {
            console.log(
                `  p${player}${
                    floor.weak ? ' weak' : ''
                }: lost ${floor.connectionsLost} away ${floor.awaySeconds}s unlisted ${floor.unlistedSeconds}s peerless ${floor.missingPeerSeconds}s clockfail ${floor.clockFailures} ws ${floor.wsUnsentKiB}K rtc ${floor.rtcUnsentKiB}K ${
                    floor.backAfterMs || ''
                } ${floor.reasons.join(';')}`
            );
        }
        console.log(
            `  weak's own: ${Object.entries(read.states).map(([state, count]) => `${state}=${count}`).join(' ')}`
        );
    }
}
