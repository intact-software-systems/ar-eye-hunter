import {
    EDGE_TRIAL_DATA_TYPE_ID,
    type EdgeTrialConfirmationSent,
    type EdgeTrialSendRecord
} from '../edge-trial-contract.ts';
import type { SimulatedProcessorTask } from '../room-bench/simulated-processor.ts';

const ACK_TYPE = /^al\.control\.ack\./;

export interface RelayFrame {
    readonly way: 'in' | 'out';
    readonly atMs: number;
    readonly typeId: string;
    /** Of a data frame: its message, and when that message was sent. */
    readonly data: { readonly messageId: string; readonly sentAtMs: number; } | undefined;
    /** Of an ACK frame that the page sent, whichever form it has. */
    readonly confirmations: readonly EdgeTrialConfirmationSent[];
}

/** What one page did from `startedAtMs`, when the room began to send, until the room had been silent for long. */
export interface RelayLoadRecord {
    readonly startedAtMs: number;
    readonly stoppedAtMs: number;
    readonly frames: readonly RelayFrame[];
    /** The tasks the page got to; those still waiting at the very end are only counted. */
    readonly tasks: readonly SimulatedProcessorTask[];
    readonly unfinishedTaskCount: number;
    /** Machine time within signing and checking, a part of the tasks. */
    readonly signatureMs: number;
    /** Of the whole room. */
    readonly sends: readonly EdgeTrialSendRecord[];
}

export interface RelayLoadFigures {
    readonly messagesPerSecond: number;
    /** Different confirmations for each message, over the messages whose confirmations the page got to. */
    readonly confirmationsPerMessage: number;
    /** While the room was sending, each second: those sent for the first time, and those sent again. */
    readonly firstConfirmationsPerSecond: number;
    readonly repeatedConfirmationsPerSecond: number;
    readonly ackFramesOutPerSecond: number;
    readonly framesInPerSecond: number;
    readonly framesOutPerSecond: number;
    /** The share of the sending time in which the page worked. */
    readonly busyShare: number;
    readonly signatureShareOfWork: number;
    readonly workMsPerFrame: number;
    readonly workMsPerConfirmation: number;
    /**
     * From sending a message to the page's last first-time confirmation of it: over all, and over the last third sent.
     * Short by the work before the frame within its own task, and too kind while tasks are unfinished.
     */
    readonly medianLagMs: number;
    readonly medianLagOfLastThirdMs: number;
    /** The longest that a task of the last second of sending waited for the page. */
    readonly longestWaitAtEndMs: number;
    /** Above 0 the page had not caught up when the run ended, and what it still owed is in no other figure. */
    readonly unfinishedTaskCount: number;
    readonly medianAcknowledgedMs: number | undefined;
    readonly states: Readonly<Record<string, number>>;
}

export function computeRelayLoadFigures(record: RelayLoadRecord): RelayLoadFigures {
    const { startedAtMs, stoppedAtMs, tasks, sends, signatureMs } = record;
    const seconds = (stoppedAtMs - startedAtMs) / 1_000;
    const frames = record.frames.filter(({ atMs }) => atMs < stoppedAtMs);
    const working = tasks.filter((task) => task.startedAtMs < stoppedAtMs);
    const workMs = sum(working.map(({ tookMs }) => tookMs));
    const confirmations = toMarkedConfirmations(record.frames);
    const inTime = confirmations.filter(({ atMs }) => atMs < stoppedAtMs);
    const messages = toMessageLags(record.frames, confirmations);
    const lastThirdFromMs = stoppedAtMs - (stoppedAtMs - startedAtMs) / 3;
    const ends = sends.filter(({ state }) => state === 'acknowledged').map((send) => send.endedAtMs! - send.atMs);
    return {
        messagesPerSecond: sends.length / seconds,
        confirmationsPerMessage: confirmations.filter(({ isFirst }) => isFirst).length / messages.length,
        firstConfirmationsPerSecond: inTime.filter(({ isFirst }) => isFirst).length / seconds,
        repeatedConfirmationsPerSecond: inTime.filter(({ isFirst }) => !isFirst).length / seconds,
        ackFramesOutPerSecond: frames.filter(({ way, typeId }) => way === 'out' && ACK_TYPE.test(typeId)).length /
            seconds,
        framesInPerSecond: frames.filter(({ way }) => way === 'in').length / seconds,
        framesOutPerSecond: frames.filter(({ way }) => way === 'out').length / seconds,
        busyShare: Math.min(1, workMs / (stoppedAtMs - startedAtMs)),
        signatureShareOfWork: signatureMs / sum(tasks.map(({ tookMs }) => tookMs)),
        workMsPerFrame: workMs / frames.length,
        workMsPerConfirmation: workMs / inTime.length,
        medianLagMs: toMedian(messages.map(({ lagMs }) => lagMs))!,
        medianLagOfLastThirdMs: toMedian(
            messages.filter(({ sentAtMs }) => sentAtMs >= lastThirdFromMs).map(({ lagMs }) => lagMs)
        )!,
        longestWaitAtEndMs: Math.max(
            0,
            ...tasks.filter(({ dueAtMs }) => dueAtMs >= stoppedAtMs - 1_000 && dueAtMs < stoppedAtMs)
                .map((task) => task.startedAtMs - task.dueAtMs)
        ),
        unfinishedTaskCount: record.unfinishedTaskCount,
        medianAcknowledgedMs: toMedian(ends),
        states: toCounts(sends.map(({ state }) => state))
    };
}

/** A confirmation is one page's statement about one message to one neighbour; the same again is a repeat. */
function toMarkedConfirmations(
    frames: readonly RelayFrame[]
): readonly (EdgeTrialConfirmationSent & { readonly isFirst: boolean; })[] {
    const known = new Set<string>();
    return frames.flatMap(({ confirmations }) => confirmations).map((confirmation) => {
        const { toSessionId, messageId, recipientSessionId, status } = confirmation;
        const statement = [toSessionId, messageId, recipientSessionId, status].join(' ');
        const isFirst = !known.has(statement);
        known.add(statement);
        return { ...confirmation, isFirst };
    });
}

function toMessageLags(
    frames: readonly RelayFrame[],
    confirmations: readonly (EdgeTrialConfirmationSent & { readonly isFirst: boolean; })[]
): readonly { readonly sentAtMs: number; readonly lagMs: number; }[] {
    const sentAtById = new Map(
        frames.flatMap(({ typeId, data }) =>
            typeId === EDGE_TRIAL_DATA_TYPE_ID && data !== undefined ? [[data.messageId, data.sentAtMs]] : []
        )
    );
    const lastById = new Map(
        confirmations.filter(({ isFirst }) => isFirst).map(({ messageId, atMs }) => [messageId, atMs])
    );
    return [...lastById].flatMap(([messageId, atMs]) => {
        const sentAtMs = sentAtById.get(messageId);
        return sentAtMs === undefined ? [] : [{ sentAtMs, lagMs: atMs - sentAtMs }];
    });
}

function toMedian(values: readonly number[]): number | undefined {
    return [...values].sort((left, right) => left - right)[values.length >> 1];
}

function toCounts(values: readonly string[]): Record<string, number> {
    const counts: Record<string, number> = {};
    values.forEach((value) => counts[value] = (counts[value] ?? 0) + 1);
    return counts;
}

function sum(values: readonly number[]): number {
    return values.reduce((total, value) => total + value, 0);
}
