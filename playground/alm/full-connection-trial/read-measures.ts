import { readFileSync } from 'node:fs';

import type { Kind } from './page.ts';
import { readRefusals, readServerWrites } from './read-server-writes.ts';
import type { TrialRun } from './run-trial.ts';

/** The measures of the rules in `../alm-full-connection-trial.md`, of one run's file. Shares are in percent. */
export interface Measures {
    /** The named measure: the plain mean of the next two. */
    readonly commandInTime: number;
    /** From, and to, the players the condition names; from and to everybody when it names none. */
    readonly commandOwn: number;
    readonly commandTo: number;
    /** `command`s of the last 30 s of a narrow path, which may arrive after it is free; no other share counts them. */
    readonly commandTail: number;
    readonly commandWithin5s: number;
    readonly notificationOwn: number;
    readonly notificationTo: number;
    readonly liveOwn: number;
    readonly liveTo: number;
    /** Copies between two players the condition does not name. */
    readonly healthyLive: number;
    readonly healthyCommand: number;
    readonly healthyNotification: number;
    /** From `app-away` until the application has entered the room again, a player is not in it. */
    readonly inRoom: number;
    /** By the server's own list of the room, read once a second. */
    readonly listed: number;
    /** `command`s said to have failed that everybody had, and said to be acknowledged that somebody never got. */
    readonly wronglyFailed: number;
    readonly wronglyAcknowledged: number;
    /** Median seconds from the send to the end of a `command` that did not reach everybody. */
    readonly secondsToFailure: number;
    readonly secondsUntilGoodAgain: number;
    /** The longest time, in seconds, a sender neither had a `live` value kept by the named player nor was told so. */
    readonly longestSilence: number;
    readonly refused: number;
    readonly refusedUnanswered: number;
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
    readonly sessionIds: readonly string[];
    readonly roster: readonly (readonly [number, readonly string[] | null])[];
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
    const inBad = copies.filter(({ due }) => due >= badStartedAt && due < badEndedAt);
    const judgedUntil = run.weak.length > 0 ? badEndedAt - LIFETIME_MS.command : badEndedAt;
    const bad = inBad.filter(({ due }) => due < judgedUntil);
    const isNamed = (player: number) => named.length === 0 || named.includes(player);
    const touches = ({ sender, receiver }: Copy) => isNamed(sender) || isNamed(receiver);
    const isOwn = ({ sender }: Copy) => isNamed(sender);
    const isTo = ({ receiver }: Copy) => isNamed(receiver);
    const share = (kind: Kind, isCounted: (copy: Copy) => boolean, withinMs = LIFETIME_MS[kind]) =>
        toPercent(bad.filter((copy) => copy.kind === kind && isCounted(copy)), ({ age }) => age <= withinMs);
    const writes = named.length === 0 ? undefined : readServerWrites(file, named[0]!);
    const refusals = readRefusals(file);
    return {
        commandInTime: toMean([share('command', isOwn), share('command', isTo)]),
        commandOwn: share('command', isOwn),
        commandTo: share('command', isTo),
        commandTail: toPercent(
            inBad.filter((copy) => copy.kind === 'command' && copy.due >= judgedUntil && touches(copy)),
            ({ age }) => age <= LIFETIME_MS.command
        ),
        commandWithin5s: share('command', touches, 5000),
        notificationOwn: share('notification', isOwn),
        notificationTo: share('notification', isTo),
        liveOwn: share('live', isOwn),
        liveTo: share('live', isTo),
        healthyLive: share('live', (copy) => !touches(copy)),
        healthyCommand: share('command', (copy) => !touches(copy)),
        healthyNotification: share('notification', (copy) => !touches(copy)),
        inRoom: toMean(
            (named.length === 0 ? trial.logs.keys().toArray() : named).map((player) => toShareInRoom(trial, player))
        ),
        listed: toShareListed(trial, named),
        ...toCommandEnds(trial, bad, judgedUntil),
        secondsUntilGoodAgain: toSecondsUntilGoodAgain(copies.filter(touches), badEndedAt),
        longestSilence: toLongestSilence(trial, named, inBad),
        refused: refusals.refused,
        refusedUnanswered: refusals.unanswered,
        secondCopies: (writes?.command?.again ?? 0) + (writes?.notification?.again ?? 0),
        liveCopies: writes?.live?.copies ?? 0,
        mostUnsentKiB: writes?.unsentKiB.max ?? 0,
        processor: trial.processorBusy * 100
    };
}

/** The player whose path, processor or socket the condition spoils; none on a good network and at a refusing server. */
export function toNamedPlayers(run: TrialRun): readonly number[] {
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

function toShareListed({ roster, sessionIds, badStartedAt, badEndedAt }: RunFile, named: readonly number[]): number {
    const players = named.length === 0 ? [...sessionIds.keys()] : named;
    const readings = roster.filter(([at, ids]) => at >= badStartedAt && at < badEndedAt && ids !== null);
    return toPercent(
        readings.flatMap(([, ids]) => players.map((player) => ids!.includes(sessionIds[player]!))),
        (isListed) => isListed
    );
}

function toCommandEnds(
    { logs, badStartedAt }: RunFile,
    bad: readonly Copy[],
    judgedUntil: number
): Pick<Measures, 'wronglyFailed' | 'wronglyAcknowledged' | 'secondsToFailure'> {
    const missed = new Set(
        bad.filter(({ kind, age }) => kind === 'command' && age === Infinity).map(({ sender, due }) =>
            `${sender}/${due}`
        )
    );
    const commands = logs.flatMap((log, sender) =>
        log.sends.filter(([kind, , due]) => kind === 'command' && due >= badStartedAt && due < judgedUntil)
            .map(([, , due, offeredAt, handle]) => {
                const [state, , endedAt] = log.states[handle] ?? ['', '', 0];
                return { isMissed: missed.has(`${sender}/${due}`), state, seconds: (endedAt - offeredAt) / 1000 };
            })
    );
    const failures = commands.filter(({ isMissed, state }) => isMissed && FAILED_STATES.has(state))
        .map(({ seconds }) => seconds).toSorted((left, right) => left - right);
    return {
        wronglyFailed: toPercent(commands, ({ isMissed, state }) => FAILED_STATES.has(state) && !isMissed),
        wronglyAcknowledged: toPercent(commands, ({ isMissed, state }) => state === 'acknowledged' && isMissed),
        secondsToFailure: failures[Math.floor(failures.length / 2)] ?? NaN
    };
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

function toLongestSilence(
    { logs, badStartedAt, badEndedAt }: RunFile,
    named: readonly number[],
    inBad: readonly Copy[]
): number {
    const silences = named.flatMap((receiver) =>
        [...logs.keys()].filter((sender) =>
            logs[sender]!.sends.some(([kind]) => kind === 'live') && sender !== receiver
        )
            .map((sender) => {
                const kept = inBad.filter((copy) =>
                    copy.kind === 'live' && copy.sender === sender && copy.receiver === receiver &&
                    copy.age <= LIFETIME_MS.live
                ).map(({ due, age }) => due + age);
                const told = logs[sender]!.noneKept.map(([at]) => at).filter((at) =>
                    at >= badStartedAt && at < badEndedAt
                );
                const moments = [badStartedAt, ...kept, ...told, badEndedAt].toSorted((left, right) => left - right);
                return Math.max(...moments.slice(1).map((at, index) => at - moments[index]!)) / 1000;
            })
    );
    return silences.length === 0 ? NaN : Math.max(...silences);
}

/** NaN, and so no measure, where there is nothing to count. */
function toPercent<T>(all: readonly T[], isCounted: (one: T) => boolean): number {
    return all.filter(isCounted).length / all.length * 100;
}

function toMean(values: readonly number[]): number {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}
