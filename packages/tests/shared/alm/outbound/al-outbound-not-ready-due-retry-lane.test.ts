import { afterEach, describe, expect, it, vi } from 'vitest';

import { AL_SUBMISSION_NOT_READY_RETRY_MS } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AL_OUTBOUND_WORK_PAGE_SIZE } from '@shared/alm/outbound/al-outbound-work-entry.ts';

import { createDefaultOutboundTestRuntime, createOutboundMessage } from '../outbound-runtime-test-fixture.ts';

/**
 * The real outbound runtime, its store lane and its work loop over the in-memory stores, on fake timers: one message's
 * carrier answers `not-ready` (retry after 50 ms) on every submission while the batch that claimed it also holds 13
 * sends whose submission takes 100 ms each. Three `attempt-settled not-ready` facts in a row are what hands a message
 * over to the other carrier (`resolve-al-delivery-fallback-trigger.ts`).
 */
const SLOW_SEND_MS = 100;
const SLOW_SEND_COUNT = 13;
const NOT_READY_MSG = 'a-not-ready';
const GATE_MSG = 'gate';

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

interface NotReadyLaneRun {
    /** Each `attempt-settled not-ready` of the message, in ms after its first. */
    readonly notReadyAtMs: readonly number[];
    /** Each carrier submission in order: the message's resource id and its start in ms after the first not-ready. */
    readonly submissions: readonly string[];
    /** Every other fact stated of the not-ready message. */
    readonly otherFacts: readonly string[];
}

/**
 * `sustained`: each slow send that starts admits one more slow send, the way a busy sender's are, so a not-ready row
 * that waits for its batch's end meets a batch as loaded behind it. Otherwise the 13 slow sends are the only load. A
 * row run again inside its batch has its three attempts in the first one, whichever the load.
 */
interface NotReadyLaneInput {
    readonly sustained: boolean;
    /** The not-ready message's time to live; its deadline is counted from its admission. */
    readonly notReadyTtlMs: number;
    /** Hands the message over to another carrier once it stated this many not-ready attempts; never when undefined. */
    readonly handOverAfter: number | undefined;
    /** How long the case runs past the first not-ready attempt, unless three attempts end it first. */
    readonly runForMs: number | 'until-three-attempts';
}

async function runNotReadyBesideSlowSends(input: NotReadyLaneInput): Promise<NotReadyLaneRun> {
    const { sustained } = input;
    vi.useFakeTimers();
    const notReadyAt: number[] = [];
    const submissions: string[] = [];
    const otherFacts: string[] = [];
    const gate = Promise.withResolvers<void>();
    const gateEntered = Promise.withResolvers<void>();
    const resourceIds = new Map<string, string>();
    let replacements = 0;
    let measured = false;
    const dueAdmissions: string[] = [];
    const dueHandOvers: string[] = [];
    const runtime = createDefaultOutboundTestRuntime({
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ message: msg.id.msgId }]
        }),
        settlements: (fact) => {
            if (resourceIds.get(fact.msgId) !== NOT_READY_MSG) {
                return;
            }
            if (fact.kind === 'attempt-settled' && fact.outcome === 'not-ready') {
                notReadyAt.push(Date.now());
                if (notReadyAt.length === input.handOverAfter) {
                    dueHandOvers.push(fact.msgId);
                }
            }
            else if (fact.kind !== 'attempt-started' && fact.kind !== 'admission') {
                otherFacts.push(`${fact.kind}@${Date.now() - notReadyAt[0]}`);
            }
        },
        sendPreparedMessage: async (prepared) => {
            const resourceId = resourceIds.get(prepared.message ?? '') ?? 'unknown';
            if (resourceId === GATE_MSG) {
                gateEntered.resolve();
                await gate.promise;
                return { status: 'sent', submissionAttempted: true };
            }
            submissions.push(`${resourceId}@${notReadyAt.length === 0 ? 0 : Date.now() - notReadyAt[0]}`);
            if (resourceId === NOT_READY_MSG) {
                return {
                    status: 'not-ready',
                    submissionAttempted: false,
                    reason: 'The carrier is not ready.',
                    retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS
                };
            }
            if (sustained && !measured && replacements < 60) {
                replacements += 1;
                dueAdmissions.push(`r-${String(replacements).padStart(2, '0')}`);
            }
            await new Promise((resolve) => setTimeout(resolve, SLOW_SEND_MS));
            return { status: 'sent', submissionAttempted: true };
        }
    });
    const admit = async (resourceId: string): Promise<string> => {
        const ttlMs = resourceId === NOT_READY_MSG ? input.notReadyTtlMs : 120_000;
        const msg = createOutboundMessage(resourceId, { ttlMs });
        resourceIds.set(msg.id.msgId, resourceId);
        expect((await runtime.enqueueIfAbsent(msg)).verdict.kind).toBe('admitted');
        return msg.id.msgId;
    };
    await runtime.ready();
    // The gate's send holds the first batch open while the 14 rows commit, so one batch claims them all.
    await admit(GATE_MSG);
    await gateEntered.promise;
    await admit(NOT_READY_MSG);
    for (let index = 1; index <= SLOW_SEND_COUNT; index += 1) {
        await admit(`s-${String(index).padStart(2, '0')}`);
    }
    expect(SLOW_SEND_COUNT + 1).toBeLessThanOrEqual(AL_OUTBOUND_WORK_PAGE_SIZE);
    gate.resolve();
    const { runForMs } = input;
    for (
        let elapsedMs = 0;
        runForMs === 'until-three-attempts' ? elapsedMs < 20_000 && notReadyAt.length < 3 : elapsedMs < runForMs;
        elapsedMs += 10
    ) {
        await vi.advanceTimersByTimeAsync(10);
        for (const msgId of dueHandOvers.splice(0)) {
            void runtime.handOver(msgId);
        }
        for (const resourceId of dueAdmissions.splice(0)) {
            await admit(resourceId);
        }
    }
    measured = true;
    const run = {
        notReadyAtMs: notReadyAt.map((atMs) => atMs - notReadyAt[0]),
        submissions: submissions.slice(0, 24),
        otherFacts
    };
    // The send in flight ends on the fake clock, which disposal waits for.
    const disposing = runtime.dispose();
    await vi.advanceTimersByTimeAsync(2 * SLOW_SEND_MS);
    await disposing;
    return run;
}

describe('a send whose carrier answers not-ready beside 13 sends of 100 ms each', () => {
    it.each([
        { load: 'one loaded batch', sustained: false },
        { load: 'every batch loaded', sustained: true }
    ])('states its third not-ready attempt within two slow sends of its first: $load', async ({ sustained }) => {
        const run = await runNotReadyBesideSlowSends({
            sustained,
            notReadyTtlMs: 120_000,
            handOverAfter: undefined,
            runForMs: 'until-three-attempts'
        });

        expect(run.notReadyAtMs).toHaveLength(3);
        expect(run.otherFacts).toEqual([]);
        // The row falls due 50 ms into a 100 ms send, so each next attempt waits for one send in flight at most.
        expect(run.notReadyAtMs[2]).toBeLessThanOrEqual(2 * SLOW_SEND_MS);
    }, 60_000);

    it('states the message expired once when its deadline passes while its row waits in the batch', async () => {
        // The message is admitted while the gate's send holds the batch, so its deadline is 220 ms after its first run.
        const run = await runNotReadyBesideSlowSends({
            sustained: false,
            notReadyTtlMs: 220,
            handOverAfter: undefined,
            runForMs: 2_000
        });

        expect(run.otherFacts.filter((fact) => fact.startsWith('expired'))).toHaveLength(1);
    }, 60_000);

    it('runs no further attempt of a message handed over on its third not-ready attempt', async () => {
        const run = await runNotReadyBesideSlowSends({
            sustained: false,
            notReadyTtlMs: 120_000,
            handOverAfter: 3,
            runForMs: 2_000
        });

        expect(run.notReadyAtMs).toHaveLength(3);
        expect(run.submissions.filter((submission) => submission.startsWith(NOT_READY_MSG))).toHaveLength(3);
    }, 60_000);
});
