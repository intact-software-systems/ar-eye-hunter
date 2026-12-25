import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundSettledSendResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { decodeALOutboundTransportMessage, toALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { ALWorkClaimLeases } from '@shared/alm/work/al-work-claim-leases.ts';
import { toRtcChildCopy } from '@shared/multicast/dispatch-plan/rtc-child-copy-order.ts';
import {
    RTC_LATE_CHILD_MAX_COPIES,
    RtcLateChildCopies,
    type RtcLateChildrenInput
} from '@shared/multicast/dispatch-plan/rtc-late-child-copies.ts';
import { isRtcAwaitedOwnCopy, RtcOwnLateChildren } from '@shared/multicast/dispatch-plan/rtc-own-late-children.ts';
import { createDefaultTimers, type Timers } from '@shared/resilience/timers.ts';

const CHILD = 'child';
/** How often a page draws at 60 Hz. */
const DRAWING_INTERVAL_MS = 16;
const SENT: ALOutboundSettledSendResult = { status: 'sent', submissionAttempted: true };

interface CopyRun {
    readonly msgId: string;
    readonly senderId?: string;
    readonly signal?: AbortSignal;
    readonly stream?: 'plain' | 'live';
    /** This session's own message, planned while the channel was open; absent, a relayed one. */
    readonly ownOnTime?: ALMessage;
}

interface LateChildCopiesFixture {
    readonly copies: RtcLateChildCopies;
    readonly ownLateChildren: RtcOwnLateChildren;
    readonly sent: readonly string[];
    openChannel(): void;
    /** Runs the row of one copy, as a claim of it does. */
    run(input: CopyRun): Promise<ALOutboundSettledSendResult>;
}

/** The copies of a session to one child whose channel is closed; `onSubmit` runs with each submission. */
function createLateChildCopies(timers: Timers = createDefaultTimers(), onSubmit = () => {}): LateChildCopiesFixture {
    const sent: string[] = [];
    let open = false;
    const { admissionStore } = createDefaultInMemoryALOutboundRuntimeStores({
        nowMs: timers.nowMs,
        canonicalScope: 'browser-session:parent',
        decodePrepared: decodeALOutboundTransportMessage
    });
    const ownLateChildren = new RtcOwnLateChildren({
        selfPeerId: 'parent',
        timers,
        ownsStoredWorkAlone: () => true,
        readStoredSends: async () => admissionStore
    });
    const copies = new RtcLateChildCopies({
        timers,
        isChannelOpen: () => open,
        ownLateChildren,
        diagnostics: undefined
    });
    return {
        copies,
        ownLateChildren,
        sent,
        openChannel: () => {
            open = true;
        },
        run: async ({ msgId, senderId = 'parent', signal = new AbortController().signal, stream = 'plain', ownOnTime }) => {
            const result = await copies.send({
                copy: toRtcChildCopy(ownOnTime ?? createFrame({ msgId, senderId }), CHILD),
                isAwaited: ownOnTime === undefined,
                ownMessage: ownOnTime,
                lifecycle: { signal, expiresAtMs: undefined },
                isOrdered: () => stream === 'plain',
                readRefusal: () => undefined,
                submit: async () => {
                    sent.push(senderId === 'parent' ? msgId : `${senderId}/${msgId}`);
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
        /** Runs the next due callback and every microtask it leads to; answers how long they worked. */
        runTask: async () => {
            const next = due.reduce((first, timer) => timer.atMs < first.atMs ? timer : first);
            due = due.filter((timer) => timer !== next);
            nowMs = Math.max(nowMs, next.atMs);
            const startedAtMs = nowMs;
            await next.run();
            await new Promise((resolve) => setImmediate(resolve));
            return nowMs - startedAtMs;
        }
    };
}

function createFrame(id: Partial<ALMessage['id']> = {}): ALMessage {
    const frame = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'parent',
        route: { topicId: 'chat', resourceId: 'frame', contextId: 'room' },
        groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
        typeId: 'chat.message.v1',
        resource: { text: 'frame' },
        options: { reliability: 'at-least-once', ttlMs: 30_000 }
    });
    return { ...frame, id: { ...frame.id, ...id } };
}

function toLateChildrenInput(msg: ALMessage): RtcLateChildrenInput {
    return { msg, fromPeerId: 'parent', neighborPeerIds: ['parent', CHILD], readyPeerIds: ['parent'], qos: {}, plan: 'dispatch', nowMs: Date.now() };
}

describe('the copies a session holds for a child whose channel is closed', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('do not make the child a late one of an own message that waits behind them in an open channel alone', async () => {
        const { ownLateChildren, openChannel, run, sent } = createLateChildCopies();
        const waiting = run({ msgId: 'waiting' });
        openChannel();
        const message = createFrame();
        const behind = run({ msgId: message.id.msgId, ownOnTime: message });
        await vi.advanceTimersByTimeAsync(1_000);
        await Promise.all([waiting, behind]);

        expect(sent).toEqual(['waiting', message.id.msgId]);
        expect(await ownLateChildren.readPeerIds(message)).toEqual([]);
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

    it.each([
        { streams: 'one stream', toSenderId: () => 'parent' },
        { streams: 'as many streams', toSenderId: (index: number) => `sender-${index}` }
    ])('of $streams all leave once the channel opened, and let the page draw in between', async ({ toSenderId }) => {
        const { timers, work, runTask } = createTaskTimers();
        const { run, openChannel, sent } = createLateChildCopies(timers, () => work(3));
        const runs = Array.from({ length: RTC_LATE_CHILD_MAX_COPIES }, (_, index) => run({ msgId: `kept-${index}`, senderId: toSenderId(index) }));
        openChannel();
        const taskDurationsMs: number[] = [];
        while (sent.length < runs.length && timers.nowMs() < 4_000) {
            taskDurationsMs.push(await runTask());
        }

        expect(await Promise.all(runs)).toEqual(runs.map(() => SENT));
        expect(Math.max(...taskDurationsMs)).toBeLessThan(DRAWING_INTERVAL_MS);
    });

    it('leave in the order of their own senders although two senders gave a message the same id', async () => {
        const { run, openChannel, sent } = createLateChildCopies();
        const runs = [['x', 'same'], ['x', 'second'], ['y', 'first'], ['y', 'same']].map(([senderId, msgId]) => run({ senderId, msgId }));
        openChannel();
        await vi.advanceTimersByTimeAsync(100);
        await Promise.all(runs);

        expect(sent.filter((name) => name.startsWith('x/'))).toEqual(['x/same', 'x/second']);
        expect(sent.filter((name) => name.startsWith('y/'))).toEqual(['y/first', 'y/same']);
    });

    it('leave once each although a message of another sender with the same id ended', async () => {
        const { copies, run, openChannel, sent } = createLateChildCopies();
        const runs = [run({ senderId: 'x', msgId: 'same' }), run({ senderId: 'y', msgId: 'same' })];
        copies.acceptSettlement({ kind: 'cancelled', msgId: 'same', carrier: 'rtc', atMs: Date.now(), traceId: 'trace' });
        await vi.advanceTimersByTimeAsync(0);
        const [, survivor] = await Promise.all(runs);
        expect(survivor).toMatchObject({ status: 'not-ready', retryAfterMs: 1 });
        const again = run({ senderId: 'y', msgId: 'same' });
        openChannel();
        await vi.advanceTimersByTimeAsync(100);

        expect(await again).toEqual(SENT);
        expect(sent).toEqual(['y/same']);
    });
});

describe('an own copy that waits for its child\'s channel', () => {
    const frame = createFrame();
    const toCopy = (targets: ALMessage['targets'], visitedPeerIds: readonly string[] | undefined): ALMessage => ({
        ...frame,
        targets,
        forwarding: { nextHopPeerIds: [CHILD] },
        diagnostics: visitedPeerIds === undefined ? undefined : { visitedPeerIds }
    });

    it.each([
        { copy: 'planned while the channel was closed', message: toCopy(frame.targets, ['self', 'open']), isAwaited: true },
        { copy: 'of a dispatch or repair that names the child', message: toCopy(frame.targets, ['self', CHILD]), isAwaited: false },
        { copy: 'that names no visited peer', message: toCopy(frame.targets, undefined), isAwaited: false },
        { copy: 'to the one peer it names', message: toCopy({ mode: 'unicast', toPeerId: CHILD }, ['self']), isAwaited: false },
        { copy: 'without a target', message: toCopy(undefined, ['self']), isAwaited: false }
    ])('is told from the copy alone: $copy, $isAwaited', ({ message, isAwaited }) => {
        expect(isRtcAwaitedOwnCopy(message, CHILD)).toBe(isAwaited);
    });
});

describe('the copies held when their owner is disposed', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('are released to run again at once, not ended, although their signal is aborted with the owner', async () => {
        const { copies, run, openChannel, sent } = createLateChildCopies();
        const owner = new AbortController();
        const runs = ['first', 'second'].map((msgId) => run({ msgId, signal: owner.signal }));
        await vi.advanceTimersByTimeAsync(1_000);
        copies.dispose();
        owner.abort();
        openChannel();
        const results = await Promise.all(runs);

        expect(results.map(({ status }) => status)).toEqual(['not-ready', 'not-ready']);
        expect(sent).toEqual([]);
        expect(vi.getTimerCount()).toBe(0);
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
        const frame = toLateChildrenInput(createFrame());
        keepCopies(run, RTC_LATE_CHILD_MAX_COPIES - 1);
        expect(copies.readLateChildren(frame)).toEqual({ awaitedPeerIds: [CHILD], leftOutPeerIds: [] });
        void run({ msgId: 'last' });

        expect(copies.readLateChildren(frame)).toEqual({ awaitedPeerIds: [CHILD], leftOutPeerIds: [] });
        expect(copies.readLateChildren(toLateChildrenInput(createFrame()))).toEqual({ awaitedPeerIds: [], leftOutPeerIds: [CHILD] });
        expect(copies.readLateChildren(toLateChildrenInput(createFrame({ msgId: frame.msg.id.msgId, senderId: 'other' }))))
            .toEqual({ awaitedPeerIds: [], leftOutPeerIds: [CHILD] });
    });

    it('makes the child it leaves out a late one of an own message alone, not of a relayed one', async () => {
        const { copies, ownLateChildren, run } = createLateChildCopies();
        keepCopies(run, RTC_LATE_CHILD_MAX_COPIES);
        const [own, relayed] = [createFrame(), createFrame()];
        copies.readLateChildren({ ...toLateChildrenInput(own), fromPeerId: undefined });
        copies.readLateChildren(toLateChildrenInput(relayed));

        expect(await ownLateChildren.readPeerIds(own)).toEqual([CHILD]);
        expect(await ownLateChildren.readPeerIds(relayed)).toEqual([]);
    });

    it('does not count a copy whose row no longer runs', async () => {
        const { copies, run } = createLateChildCopies();
        keepCopies(run, RTC_LATE_CHILD_MAX_COPIES);
        await vi.advanceTimersByTimeAsync(31_000);

        expect(copies.readLateChildren(toLateChildrenInput(createFrame()))).toEqual({ awaitedPeerIds: [CHILD], leftOutPeerIds: [] });
    });

    it('does not count a copy whose forward could not be admitted', async () => {
        const { copies } = createLateChildCopies();
        for (let index = 0; index < RTC_LATE_CHILD_MAX_COPIES; index += 1) {
            const msg = createFrame();
            const prepared = toALOutboundTransportMessage({ ...msg, forwarding: { nextHopPeerIds: [CHILD] } });
            const admission = copies.admitForward(
                { plan: { msg, dropReasonCode: undefined, lane: 'volatile', preparedMessages: [prepared] }, readyPeerIds: ['parent'], nowMs: Date.now() },
                async () => await Promise.reject(new Error('The store is gone.'))
            );
            await expect(admission).rejects.toThrow('The store is gone.');
        }

        expect(copies.readLateChildren(toLateChildrenInput(createFrame()))).toEqual({ awaitedPeerIds: [CHILD], leftOutPeerIds: [] });
    });
});

/** Runs the rows of `count` copies, which the closed channel holds. */
function keepCopies(run: LateChildCopiesFixture['run'], count: number): void {
    Array.from({ length: count }, (_, index) => void run({ msgId: `kept-${index}` }));
}
