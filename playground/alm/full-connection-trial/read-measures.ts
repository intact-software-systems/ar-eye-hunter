import { readFileSync } from 'node:fs';

import type { Kind } from './page.ts';
import { readServerWrites } from './read-server-writes.ts';
import type { TrialRun } from './run-trial.ts';

/** The measures of the rules in `../alm-full-connection-trial.md`, of one run's file. Shares are in percent. */
export interface Measures {
    /** Copies between a player the condition names and any other; between all players when it names none. */
    readonly commandInTime: number;
    readonly commandWithin5s: number;
    readonly notificationOwn: number;
    readonly notificationTo: number;
    readonly liveOwn: number;
    readonly liveTo: number;
    /** Copies between two players the condition does not name. */
    readonly healthyLive: number;
    readonly healthyCommand: number;
    readonly healthyNotification: number;
    readonly inRoom: number;
    readonly wronglyFailed: number;
    readonly secondsUntilGoodAgain: number;
    /** Senders that were not told although the named player kept under 5 % of their `live`. */
    readonly untoldSenders: number;
    readonly secondCopies: number;
    readonly liveCopies: number;
    readonly mostUnsentKiB: number;
    readonly processor: number;
}

interface RunFile {
    readonly run: TrialRun;
    readonly names: readonly string[];
    readonly logs: readonly PlayerLog[];
    readonly badStartedAt: number;
    readonly badEndedAt: number;
    readonly processorBusy: number;
}
interface PlayerLog {
    readonly sends: readonly (readonly [Kind, number, number, number, number])[];
    readonly arrivals: readonly (readonly [Kind, string, number, number, number, string])[];
    readonly lifecycle: readonly (readonly [number, string, string])[];
    readonly noneKept: readonly (readonly [number, string])[];
    readonly states: readonly (readonly [string, string, number])[];
}
interface Copy {
    readonly kind: Kind;
    readonly sender: number;
    readonly receiver: number;
    readonly due: number;
    readonly age: number;
}

const LIFETIME_MS: Readonly<Record<Kind, number>> = { live: 1000, notification: 30_000, command: 30_000 };
const FAILED_STATES = new Set(['failed', 'expired', 'rejected']);

export function readMeasures(file: string): Measures {
    const trial = JSON.parse(readFileSync(file, 'utf8')) as RunFile;
    const { run, badStartedAt, badEndedAt } = trial;
    const named = toNamedPlayers(run);
    const copies = toCopies(trial);
    const bad = copies.filter(({ due }) => due >= badStartedAt && due < badEndedAt);
    const isNamed = (player: number) => named.length === 0 || named.includes(player);
    const touches = ({ sender, receiver }: Copy) => isNamed(sender) || isNamed(receiver);
    const share = (kind: Kind, isCounted: (copy: Copy) => boolean, withinMs = LIFETIME_MS[kind]) =>
        toPercent(bad.filter((copy) => copy.kind === kind && isCounted(copy)), ({ age }) => age <= withinMs);
    const writes = named.length === 0 ? undefined : readServerWrites(file, named[0]!);
    return {
        commandInTime: share('command', touches),
        commandWithin5s: share('command', touches, 5000),
        notificationOwn: share('notification', ({ sender }) => isNamed(sender)),
        notificationTo: share('notification', ({ receiver }) => isNamed(receiver)),
        liveOwn: share('live', ({ sender }) => isNamed(sender)),
        liveTo: share('live', ({ receiver }) => isNamed(receiver)),
        healthyLive: share('live', (copy) => !touches(copy)),
        healthyCommand: share('command', (copy) => !touches(copy)),
        healthyNotification: share('notification', (copy) => !touches(copy)),
        inRoom: toMean(
            (named.length === 0 ? trial.logs.keys().toArray() : named).map((player) => toShareInRoom(trial, player))
        ),
        wronglyFailed: toShareWronglyFailed(trial, bad),
        secondsUntilGoodAgain: toSecondsUntilGoodAgain(copies.filter(touches), badEndedAt),
        untoldSenders: toUntoldSenders(trial, named, bad),
        secondCopies: (writes?.command?.again ?? 0) + (writes?.notification?.again ?? 0),
        liveCopies: writes?.live?.copies ?? 0,
        mostUnsentKiB: writes?.unsentKiB.max ?? 0,
        processor: trial.processorBusy * 100
    };
}

/** The player whose path, processor or socket the condition spoils; none on a good network and at a refusing server. */
function toNamedPlayers(run: TrialRun): readonly number[] {
    const spoiled = run.slowPage?.player ?? run.cutSocket?.player;
    return run.weak.length > 0 ? run.weak : spoiled === undefined ? [] : [spoiled];
}

/** One copy for each send and receiver, whether it was offered or not; one that never came has an endless age. */
function toCopies({ names, logs }: RunFile): readonly Copy[] {
    const arrivedAt = new Map<string, number>();
    for (const [receiver, log] of logs.entries()) {
        for (const [kind, from, seq, , at] of log.arrivals) {
            const key = `${kind}/${from}/${seq}/${receiver}`;
            arrivedAt.set(key, Math.min(at, arrivedAt.get(key) ?? Infinity));
        }
    }
    return logs.flatMap((log, sender) =>
        log.sends.flatMap(([kind, seq, due]) =>
            [...names.keys()].filter((receiver) => receiver !== sender).map((receiver) => ({
                kind,
                sender,
                receiver,
                due,
                age: (arrivedAt.get(`${kind}/${names[sender]}/${seq}/${receiver}`) ?? Infinity) - due
            }))
        )
    );
}

function toShareInRoom({ logs, badStartedAt, badEndedAt }: RunFile, player: number): number {
    let awayMs = 0;
    let awaySince: number | undefined;
    for (const [at, kind] of [...logs[player]!.lifecycle, [badEndedAt, 'app-back', ''] as const]) {
        if (kind === 'app-away') {
            awaySince ??= at;
        }
        if (kind === 'app-back' && awaySince !== undefined) {
            awayMs += Math.max(0, Math.min(at, badEndedAt) - Math.max(awaySince, badStartedAt));
            awaySince = undefined;
        }
    }
    return 100 - awayMs / (badEndedAt - badStartedAt) * 100;
}

function toShareWronglyFailed({ logs, badStartedAt, badEndedAt }: RunFile, bad: readonly Copy[]): number {
    const missed = new Set(
        bad.filter(({ kind, age }) => kind === 'command' && age === Infinity).map(({ sender, due }) =>
            `${sender}/${due}`
        )
    );
    const commands = logs.flatMap((log, sender) =>
        log.sends.filter(([kind, , due]) => kind === 'command' && due >= badStartedAt && due < badEndedAt)
            .map(([, , due, , handle]) => ({ key: `${sender}/${due}`, state: log.states[handle]?.[0] ?? '' }))
    );
    return toPercent(commands, ({ key, state }) => FAILED_STATES.has(state) && !missed.has(key));
}

/** The first whole second after which at most one copy in twenty of every later second is late or missing. */
function toSecondsUntilGoodAgain(copies: readonly Copy[], badEndedAt: number): number {
    const slots = new Map<number, { copies: number; late: number; }>();
    for (const { kind, due, age } of copies) {
        if (kind === 'notification' || due < badEndedAt) {
            continue;
        }
        const slot = Math.floor((due - badEndedAt) / 1000);
        const count = slots.get(slot) ?? { copies: 0, late: 0 };
        slots.set(slot, { copies: count.copies + 1, late: count.late + (age > 1000 ? 1 : 0) });
    }
    return Math.max(-1, ...[...slots].filter(([, { copies, late }]) => late > copies / 20).map(([slot]) => slot)) + 1;
}

function toUntoldSenders({ logs, badStartedAt }: RunFile, named: readonly number[], bad: readonly Copy[]): number {
    return named.flatMap((receiver) =>
        [...logs.keys()].filter((sender) => {
            const values = bad.filter((copy) =>
                copy.kind === 'live' && copy.sender === sender && copy.receiver === receiver
            );
            const isTold = logs[sender]!.noneKept.some(([at]) => at >= badStartedAt);
            return values.length > 0 && toPercent(values, ({ age }) => age <= LIFETIME_MS.live) < 5 && !isTold;
        })
    ).length;
}

/** NaN, and so no measure, where there is nothing to count. */
function toPercent<T>(all: readonly T[], isCounted: (one: T) => boolean): number {
    return all.filter(isCounted).length / all.length * 100;
}

function toMean(values: readonly number[]): number {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}
