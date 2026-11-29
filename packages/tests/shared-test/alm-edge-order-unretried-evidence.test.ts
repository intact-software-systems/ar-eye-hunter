import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RallarBlackBoxBrowserRallarEvent } from '@shared-test/rallar-bb-test/browser/browser-command-contracts.ts';
import {
    createAlmConformanceRecipes,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import type { RallarBlackBoxTestMessagesSendCommand } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { EDGE_ORDER_RECEIVER_DEFAULT_LIMITS } from '@shared-web/browser/messages/edge-order/edge-order-receiver-limits.ts';
import { EdgeOrderReceiver } from '@shared-web/browser/messages/edge-order/edge-order-receiver.ts';
import {
    EDGE_ORDER_ACKNOWLEDGED_SETTLE_MS,
    EdgeOrderSender
} from '@shared-web/browser/messages/edge-order/edge-order-sender.ts';
import type { EdgeOrderStamp } from '@shared-web/browser/messages/edge-order/edge-order-stamp.ts';
import { EDGE_ORDER_DEFAULT_STREAM_WAITS } from '@shared-web/browser/messages/edge-order/edge-order-stream-waits.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { EDGE_ORDER_TEST_ROOM } from '../shared-web/messages/edge-order/edge-order-page-fixture.ts';
import { createManualTimers } from '../shared/resilience/manual-timers.ts';
import { toConformanceInput } from './alm-conformance-test-input.ts';
import { writeAlmCellStartEvents } from './write-alm-cell-start-events.ts';

/** One event the receiver's page records, at its time on the replay's clock. */
interface TimedPageEvent {
    readonly atMs: number;
    readonly event: RallarBlackBoxBrowserRallarEvent;
}

/** The recipe's verdict, the first of its claims that failed, and every failure for the assertion message. */
interface ReceiverEvidence {
    readonly ok: boolean;
    readonly firstFailedClaim: string | null;
    readonly failures: string;
}

/** What every recorded event of the cell's stream names. */
interface StreamChannel {
    readonly typeId: string;
    readonly topicId: string;
    readonly connection: string;
}

/**
 * How the sender's page spaces sends 2 to 20. It stamps send 1 at 0 and sees it acknowledged before it stamps send 2
 * at 100; the first stamp after the acknowledgement reads it, so send 2's stamp opens send 1's settle time.
 */
interface SendPace {
    readonly name: string;
    readonly spacingMs: number;
}

const KEY = 'edge-order-unretried-loss-stream';
const SENDER_ID = 'session-sender';
const TTL_MS = 30_000;
/** The page's events reach the black-box runtime this long after the replay's clock starts. */
const PAGE_OFFSET_MS = 1_000;
const ARRIVAL_LATENCY_MS = 20;
/** The least time between two arrivals at the sorter: a send that arrives behind a later one waits for it. */
const ARRIVAL_SPACING_MS = 5;

/** Every send is stamped within send 1's settle time, which ends at 600. */
const IN_SETTLE_PACE: SendPace = { name: 'in a burst inside send 1\'s settle time', spacingMs: 5 };
/** Send 2 opens the settle time and every later send is stamped after it ended, so no later stamp names send 1. */
const SLOW_PACE: SendPace = { name: 'slowly, past send 1\'s settle time', spacingMs: 600 };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function requireCell(): AlmConformanceScenario {
    const cell = createAlmConformanceRecipes(toConformanceInput('ws')).find((scenario) => scenario.scenarioKey === KEY);
    if (cell === undefined) {
        throw new Error(`Missing ${KEY} over ws.`);
    }
    return cell;
}

function toChannel(cell: AlmConformanceScenario): StreamChannel {
    const received = cell.receiver.commands.find((command) => command.kind === 'messages.received');
    if (received?.kind !== 'messages.received' || received.connection === undefined) {
        throw new Error(`${cell.receiver.recipeId} counts no message of a named connection.`);
    }
    return { typeId: received.typeId, topicId: 'room.alm-conformance', connection: received.connection };
}

function toSends(cell: AlmConformanceScenario): readonly RallarBlackBoxTestMessagesSendCommand[] {
    return cell.sender.commands.filter((command): command is RallarBlackBoxTestMessagesSendCommand => command.kind === 'messages.send');
}

function toStampedAtMs(pace: SendPace, seq: number): number {
    return seq === 1 ? 0 : 100 + pace.spacingMs * (seq - 2);
}

/** When each arrival of the order reaches the receiver's sorter, on the same clock: no send arrives before it left. */
function toArrivedAtMs(pace: SendPace, arrivalOrder: readonly number[]): readonly number[] {
    const arrivedAtMs: number[] = [];
    for (const seq of arrivalOrder) {
        const earliestMs = arrivedAtMs.length === 0 ? 0 : arrivedAtMs[arrivedAtMs.length - 1] + ARRIVAL_SPACING_MS;
        arrivedAtMs.push(Math.max(toStampedAtMs(pace, seq) + ARRIVAL_LATENCY_MS, earliestMs));
    }
    return arrivedAtMs;
}

/**
 * The stamp of each send, as the product's sender makes it for the cell's own sends: a send is retried exactly when it
 * is at-least-once and asks a receipt. The cell sends 1 to 20 in order.
 */
function toStamps(pace: SendPace, sends: readonly RallarBlackBoxTestMessagesSendCommand[]): readonly EdgeOrderStamp[] {
    const sender = new EdgeOrderSender('stream-1', EDGE_ORDER_ACKNOWLEDGED_SETTLE_MS);
    return sends.map((send, index) => {
        const seq = index + 1;
        const retried = send.reliability === 'at-least-once' && send.ack !== 'none';
        const position = sender.openSend(retried, undefined);
        const stamp = sender.stampSend(position, toStampedAtMs(pace, seq), undefined);
        if (retried) {
            sender.observeSend(position, { expiresAtMs: toStampedAtMs(pace, seq) + TTL_MS, getEnd: () => 'delivered' });
        }
        return stamp;
    });
}

function toMessageEvent(channel: StreamChannel, seq: number): RallarBlackBoxBrowserRallarEvent {
    return {
        kind: 'message',
        topic: 'rallar.browser.ws.message',
        connection: channel.connection,
        data: {
            msgId: `message-${seq}`,
            traceId: `trace-${seq}`,
            corrId: `message-${seq}`,
            typeId: channel.typeId,
            topicId: channel.topicId,
            transport: 'ws',
            payload: { marker: KEY, seq }
        }
    };
}

function toDiagnosticEvent(data: Readonly<Record<string, string | number | GroupRef>>): RallarBlackBoxBrowserRallarEvent {
    return { kind: 'diagnostic', topic: 'rallar.browser.alm.inbound_diagnostics', data };
}

/** The `edge-order-arrival` the page states for an arrival its sorter did not hand over at once. */
function toUnhandedArrivalEvent(
    channel: StreamChannel,
    stamp: EdgeOrderStamp,
    outcome: Exclude<EdgeOrderReceiver.Outcome, 'handed-over'>
): RallarBlackBoxBrowserRallarEvent {
    return toDiagnosticEvent({
        kind: 'edge-order-arrival',
        msgId: `message-${stamp.position}`,
        typeId: channel.typeId,
        senderId: SENDER_ID,
        carrier: 'ws',
        outcome,
        stream: stamp.stream,
        position: stamp.position
    });
}

/**
 * Runs `arrivalOrder` through the product's sorter on a clock that only the arrivals and the sorter's own timers move,
 * and records what the receiver's page records: a message per hand-over, a gap per reported gap, and an arrival
 * diagnostic per arrival it did not hand over at once.
 */
async function toPageEvents(
    cell: AlmConformanceScenario,
    pace: SendPace,
    arrivalOrder: readonly number[]
): Promise<readonly TimedPageEvent[]> {
    const channel = toChannel(cell);
    const stamps = toStamps(pace, toSends(cell));
    const arrivedAtMs = toArrivedAtMs(pace, arrivalOrder);
    const timers = createManualTimers(0);
    const events: TimedPageEvent[] = [];
    const record = (event: RallarBlackBoxBrowserRallarEvent) => events.push({ atMs: timers.nowMs(), event });
    const receiver = new EdgeOrderReceiver<number>(EDGE_ORDER_RECEIVER_DEFAULT_LIMITS, {
        timers,
        handOver: (seq) => record(toMessageEvent(channel, seq)),
        reportGap: (gap) => record(toDiagnosticEvent({ kind: 'edge-order-gap', ...gap }))
    });
    for (const [index, seq] of arrivalOrder.entries()) {
        await timers.advanceTo(arrivedAtMs[index]);
        const stamp = stamps[seq - 1];
        const outcome = receiver.accept({
            origin: { topicId: channel.topicId, typeId: channel.typeId, senderId: SENDER_ID, roomRef: EDGE_ORDER_TEST_ROOM },
            stamp,
            waits: EDGE_ORDER_DEFAULT_STREAM_WAITS,
            expiresAtMs: toStampedAtMs(pace, seq) + TTL_MS,
            byteLength: 64,
            message: seq
        });
        if (outcome !== 'handed-over') {
            record(toUnhandedArrivalEvent(channel, stamp, outcome));
        }
    }
    await timers.advanceTo(TTL_MS + toStampedAtMs(pace, stamps.length));
    return events;
}

/** Runs the receiver's own evidence, its waits and counts, against the page history the arrivals leave. */
async function runReceiverEvidence(pace: SendPace, arrivalOrder: readonly number[]): Promise<ReceiverEvidence> {
    const cell = requireCell();
    const pageEvents = await toPageEvents(cell, pace, arrivalOrder);
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime();
    writeAlmCellStartEvents(runtime, cell.receiver.commands);
    for (const { atMs, event } of pageEvents) {
        setTimeout(() => runtime.receiveRallarBrowserEvent(event), PAGE_OFFSET_MS + atMs);
    }
    const commands = cell.receiver.commands.filter((command) => command.kind === 'wait' || command.kind === 'messages.received');
    const result = runtime.execute({ kind: 'recipe.run', recipe: { ...cell.receiver, commands } });
    await vi.runAllTimersAsync();
    const { failures } = runtime.state();
    const firstFailedClaim = failures[0]?.commandId?.slice(cell.receiver.recipeId.length + 1) ?? null;
    return { ok: (await result).ok, firstFailedClaim, failures: JSON.stringify(failures) };
}

/**
 * The receiver's claims over `ws` must hold in every arrival order the WS path may legally produce, and fail, at the
 * claim named, when the seed's lost set or the last send is not what the receiver saw. The sends that arrive are 1, 4
 * to 8, 10 to 12, 14, 15 and 17 to 20: the seed's loss takes 2, 3, 9, 13 and 16. On the lane send 1 is acknowledged
 * before send 2 leaves, so a later send reaches the sorter before it only inside send 1's settle time.
 */
describe(`${KEY} receiver evidence over ws`, () => {
    it.each([
        {
            pace: IN_SETTLE_PACE,
            reason: 'the sends arrive in send order',
            order: [1, 4, 5, 6, 7, 8, 10, 11, 12, 14, 15, 17, 18, 19, 20],
            firstFailedClaim: null
        },
        {
            pace: IN_SETTLE_PACE,
            reason: 'send 5 overtakes send 4, as in run 46191131366',
            order: [1, 5, 4, 6, 7, 8, 10, 11, 12, 14, 15, 17, 18, 19, 20],
            firstFailedClaim: null
        },
        {
            pace: IN_SETTLE_PACE,
            reason: 'send 8 overtakes a run of four',
            order: [1, 8, 4, 5, 6, 7, 10, 12, 11, 14, 15, 19, 17, 18, 20],
            firstFailedClaim: null
        },
        {
            pace: IN_SETTLE_PACE,
            reason: 'the last send overtakes everything after the first',
            order: [1, 20, 4, 5, 6, 7, 8, 10, 11, 12, 14, 15, 17, 18, 19],
            firstFailedClaim: null
        },
        {
            pace: IN_SETTLE_PACE,
            reason: 'send 4 reaches the sorter before the acknowledged send 1',
            order: [4, 1, 5, 6, 7, 8, 10, 11, 12, 14, 15, 17, 18, 19, 20],
            firstFailedClaim: null
        },
        { pace: SLOW_PACE, reason: 'the sends arrive in send order', order: [1, 4, 5, 6, 7, 8, 10, 11, 12, 14, 15, 17, 18, 19, 20], firstFailedClaim: null },
        {
            pace: SLOW_PACE,
            reason: 'send 5 overtakes send 4, as in run 46191131366',
            order: [1, 5, 4, 6, 7, 8, 10, 11, 12, 14, 15, 17, 18, 19, 20],
            firstFailedClaim: null
        },
        { pace: SLOW_PACE, reason: 'send 8 overtakes a run of four', order: [1, 8, 4, 5, 6, 7, 10, 12, 11, 14, 15, 19, 17, 18, 20], firstFailedClaim: null },
        {
            pace: SLOW_PACE,
            reason: 'the last send overtakes everything after the first',
            order: [1, 20, 4, 5, 6, 7, 8, 10, 11, 12, 14, 15, 17, 18, 19],
            firstFailedClaim: null
        },
        {
            pace: IN_SETTLE_PACE,
            reason: 'a lost send is handed over',
            order: [1, 2, 4, 5, 6, 7, 8, 10, 11, 12, 14, 15, 17, 18, 19, 20],
            firstFailedClaim: 'received-16'
        },
        {
            pace: IN_SETTLE_PACE,
            reason: 'a lost send arrives late',
            order: [1, 4, 2, 5, 6, 7, 8, 10, 11, 12, 14, 15, 17, 18, 19, 20],
            firstFailedClaim: 'no-arrival-2'
        },
        {
            pace: IN_SETTLE_PACE,
            reason: 'the last send never arrives',
            order: [1, 4, 5, 6, 7, 8, 10, 11, 12, 14, 15, 17, 18, 19],
            firstFailedClaim: 'received-last-send'
        },
        {
            pace: SLOW_PACE,
            reason: 'a lost send is handed over',
            order: [1, 2, 4, 5, 6, 7, 8, 10, 11, 12, 14, 15, 17, 18, 19, 20],
            firstFailedClaim: 'received-16'
        },
        {
            pace: SLOW_PACE,
            reason: 'a lost send arrives late',
            order: [1, 4, 2, 5, 6, 7, 8, 10, 11, 12, 14, 15, 17, 18, 19, 20],
            firstFailedClaim: 'no-arrival-2'
        },
        {
            pace: SLOW_PACE,
            reason: 'the last send never arrives',
            order: [1, 4, 5, 6, 7, 8, 10, 11, 12, 14, 15, 17, 18, 19],
            firstFailedClaim: 'received-last-send'
        }
    ])('sent $pace.name, when $reason, first fails at $firstFailedClaim', async ({ pace, order, firstFailedClaim }) => {
        const evidence = await runReceiverEvidence(pace, order);

        expect(evidence.firstFailedClaim, evidence.failures).toBe(firstFailedClaim);
        expect(evidence.ok).toBe(firstFailedClaim === null);
    });
});
