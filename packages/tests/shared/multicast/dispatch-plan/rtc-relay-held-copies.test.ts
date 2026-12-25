import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOutboundSettledSendResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { ALWorkClaimLeases } from '@shared/alm/work/al-work-claim-leases.ts';
import {
    RTC_RELAY_LATE_CHILD_MAX_COPIES,
    RtcRelayLateChildCopies,
    type RtcRelayedFrame
} from '@shared/multicast/dispatch-plan/rtc-relay-late-child-copies.ts';
import { createDefaultTimers, type Timers } from '@shared/resilience/timers.ts';

const CHILD = 'child';
const SENT: ALOutboundSettledSendResult = { status: 'sent', submissionAttempted: true };

interface CopyRun {
    readonly msgId: string;
    readonly signal?: AbortSignal;
    readonly stream?: 'plain' | 'live';
}

interface LateChildCopiesFixture {
    readonly copies: RtcRelayLateChildCopies;
    readonly sent: readonly string[];
    openChannel(): void;
    /** Runs the row of one copy, as a claim of it does. */
    run(input: CopyRun): Promise<ALOutboundSettledSendResult>;
}

/** The copies of a relay to one child whose channel is closed; `onSubmit` runs with each submission. */
function createLateChildCopies(timers: Timers = createDefaultTimers(), onSubmit = () => {}): LateChildCopiesFixture {
    const sent: string[] = [];
    let open = false;
    const copies = new RtcRelayLateChildCopies({ timers, isChannelOpen: () => open });
    return {
        copies,
        sent,
        openChannel: () => {
            open = true;
        },
        run: async ({ msgId, signal = new AbortController().signal, stream = 'plain' }) => {
            const result = await copies.send({
                copy: { childPeerId: CHILD, streamKey: 'stream', msgId },
                lifecycle: { signal, expiresAtMs: undefined },
                isOrdered: () => stream === 'plain',
                readRefusal: () => undefined,
                submit: async () => {
                    sent.push(msgId);
                    onSubmit();
                    return SENT;
                }
            });
            return result.status === 'queued' ? await result.settled : result;
        }
    };
}

/** The signal of a row whose claim was lost, as the work loop's leases abort it. */
function readLostClaimSignal(): AbortSignal {
    const unused = async (): Promise<never> => {
        throw new Error('No claim is renewed here.');
    };
    const leases = new ALWorkClaimLeases({
        port: { leaseMs: 10_000, renewAll: unused, releaseAll: unused, readEntry: unused },
        clock: { nowMs: () => Date.now() },
        timers: createDefaultTimers(),
        reportFailure: () => undefined
    });
    return leases.getSignal({ topicId: 'topic', resourceId: 'row', contextId: 'room' });
}

/** Timers whose clock moves with the work done alone, each due callback a task of its own. */
function createTaskTimers() {
    let nowMs = 0;
    let due: { readonly run: () => void | Promise<void>; readonly atMs: number; }[] = [];
    return {
        timers: {
            nowMs: () => nowMs,
            schedule: (run: () => void | Promise<void>, delayMs: number) => {
                const timer = { run, atMs: nowMs + delayMs };
                due.push(timer);
                return () => {
                    due = due.filter((other) => other !== timer);
                };
            }
        },
        work: (durationMs: number) => {
            nowMs += durationMs;
        },
        /** Runs the next due callback and every microtask it leads to. */
        runTask: async () => {
            const next = due.reduce((first, timer) => timer.atMs < first.atMs ? timer : first);
            due = due.filter((timer) => timer !== next);
            nowMs = Math.max(nowMs, next.atMs);
            await next.run();
            await new Promise((resolve) => setImmediate(resolve));
        }
    };
}

function createFrame(): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'parent',
        route: { topicId: 'chat', resourceId: 'frame', contextId: 'room' },
        groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
        typeId: 'chat.message.v1',
        resource: { text: 'frame' },
        options: { reliability: 'at-least-once', ttlMs: 30_000 }
    });
}

function toRelayedFrame(msg: ALMessage): RtcRelayedFrame {
    return { msg, fromPeerId: 'parent', acceptedPeerIds: ['parent', CHILD], readyPeerIds: ['parent'], qos: {}, nowMs: Date.now() };
}

describe('the copies a relay holds for a child whose channel is closed', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('wait for one whose claim was lost, and leave once each after it ran again', async () => {
        const { run, openChannel, sent } = createLateChildCopies();
        const claim = new AbortController();
        const lost = run({ msgId: 'first', signal: claim.signal });
        const second = run({ msgId: 'second' });
        await vi.advanceTimersByTimeAsync(1_000);
        claim.abort(readLostClaimSignal().reason);
        expect(await lost).toMatchObject({ status: 'cancelled' });
        openChannel();
        await vi.advanceTimersByTimeAsync(1_000);
        expect(sent).toEqual([]);

        await run({ msgId: 'first' });
        await vi.advanceTimersByTimeAsync(100);
        await second;
        expect(sent).toEqual(['first', 'second']);
    });

    it('leave in the order of their first runs when the channel closed after they were planned', async () => {
        const { run, openChannel, sent } = createLateChildCopies();
        const runs = [run({ msgId: 'first' }), run({ msgId: 'second' })];
        await vi.advanceTimersByTimeAsync(1_000);
        expect(sent).toEqual([]);
        openChannel();
        await vi.advanceTimersByTimeAsync(100);
        await Promise.all(runs);

        expect(sent).toEqual(['first', 'second']);
    });

    it('are not held up by a copy whose row no longer runs', async () => {
        const { run, openChannel } = createLateChildCopies();
        void run({ msgId: 'gone' });
        await vi.advanceTimersByTimeAsync(27_000);
        const kept = run({ msgId: 'kept' });
        openChannel();
        await vi.advanceTimersByTimeAsync(3_200);

        expect(await kept).toEqual(SENT);
    });

    it('are not held up by a newest-value copy, which runs again to be compared with its successor', async () => {
        const { run, openChannel, sent } = createLateChildCopies();
        const live = run({ msgId: 'live', stream: 'live' });
        const plain = run({ msgId: 'plain' });
        openChannel();
        await vi.advanceTimersByTimeAsync(100);

        expect(await plain).toEqual(SENT);
        expect(await live).toMatchObject({ status: 'not-ready' });
        expect(sent).toEqual(['plain']);
    });

    it('state whether they wait for the channel or for an earlier copy', async () => {
        const { run, openChannel } = createLateChildCopies();
        const first = run({ msgId: 'first' });
        await vi.advanceTimersByTimeAsync(1_000);
        const second = run({ msgId: 'second' });
        await vi.advanceTimersByTimeAsync(3_000);
        expect(await first).toMatchObject({ reason: 'The channel to peer child is closed' });
        openChannel();
        await vi.advanceTimersByTimeAsync(1_000);
        expect(await second).toMatchObject({ reason: 'An earlier copy to peer child is unsent' });
    });

    it('leave in order in tasks of about 8 ms once the channel opened', async () => {
        const { timers, work, runTask } = createTaskTimers();
        const { run, openChannel, sent } = createLateChildCopies(timers, () => work(3));
        const names = Array.from({ length: 20 }, (_, index) => `kept-${index}`);
        names.forEach((msgId) => void run({ msgId }));
        openChannel();
        const sentPerTask: number[] = [];
        while (sent.length < names.length) {
            const before = sent.length;
            await runTask();
            sentPerTask.push(sent.length - before);
        }

        expect(Math.max(...sentPerTask)).toBe(3);
        expect(sent).toEqual(names);
    });
});

describe('the bound of the copies kept for one child', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('is read once for a message, so its forward awaits every child its receipt expects', () => {
        const { copies, run } = createLateChildCopies();
        const frame = toRelayedFrame(createFrame());
        keepCopies(run, RTC_RELAY_LATE_CHILD_MAX_COPIES - 1);
        expect(copies.readLateChildren(frame)).toEqual({ awaitedPeerIds: [CHILD], leftOutPeerIds: [] });
        void run({ msgId: 'last' });

        expect(copies.readLateChildren(frame)).toEqual({ awaitedPeerIds: [CHILD], leftOutPeerIds: [] });
        expect(copies.readLateChildren(toRelayedFrame(createFrame()))).toEqual({ awaitedPeerIds: [], leftOutPeerIds: [CHILD] });
    });

    it('does not count a copy whose row no longer runs', async () => {
        const { copies, run } = createLateChildCopies();
        keepCopies(run, RTC_RELAY_LATE_CHILD_MAX_COPIES);
        await vi.advanceTimersByTimeAsync(31_000);

        expect(copies.readLateChildren(toRelayedFrame(createFrame()))).toEqual({ awaitedPeerIds: [CHILD], leftOutPeerIds: [] });
    });

    it('does not count a copy whose forward could not be admitted', async () => {
        const { copies } = createLateChildCopies();
        for (let index = 0; index < RTC_RELAY_LATE_CHILD_MAX_COPIES; index += 1) {
            const msg = createFrame();
            const prepared = toALOutboundTransportMessage({ ...msg, forwarding: { nextHopPeerIds: [CHILD] } });
            const admission = copies.admitForward(
                { plan: { msg, dropReasonCode: undefined, lane: 'volatile', preparedMessages: [prepared] }, readyPeerIds: ['parent'], nowMs: Date.now() },
                async () => await Promise.reject(new Error('The store is gone.'))
            );
            await expect(admission).rejects.toThrow('The store is gone.');
        }

        expect(copies.readLateChildren(toRelayedFrame(createFrame()))).toEqual({ awaitedPeerIds: [CHILD], leftOutPeerIds: [] });
    });
});

/** Runs the rows of `count` copies, which the closed channel holds. */
function keepCopies(run: LateChildCopiesFixture['run'], count: number): void {
    Array.from({ length: count }, (_, index) => void run({ msgId: `kept-${index}` }));
}
