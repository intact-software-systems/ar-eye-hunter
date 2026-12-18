import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RallarRoomMessageChannelDefinition } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import {
    createEdgeOrderPage,
    EDGE_ORDER_TEST_MOVES,
    readEdgeOrderDrops,
    settleTurns,
    type EdgeOrderPage,
    type EdgeOrderTestMove
} from './edge-order-page-fixture.ts';

interface SeenMove {
    readonly n: number;
    readonly stream: string | undefined;
    readonly position: number | undefined;
}

interface Receiver {
    readonly page: EdgeOrderPage;
    readonly seen: SeenMove[];
}

/** A page that listens on both carriers and records what its listeners were given, in order. */
function createReceiver(
    sessionId: string,
    handle: (move: EdgeOrderTestMove, page: EdgeOrderPage) => void | Promise<void> = () => {},
    onOrderGap: RallarRoomMessageChannelDefinition['onOrderGap'] = undefined
): Receiver {
    const page = createEdgeOrderPage({ sessionId });
    const seen: SeenMove[] = [];
    const channel = page.messages.room<EdgeOrderTestMove>({ ...EDGE_ORDER_TEST_MOVES, onOrderGap });
    const record = async (payload: EdgeOrderTestMove, message: { order?: { stream: string; position: number; }; }) => {
        seen.push({ n: payload.n, stream: message.order?.stream, position: message.order?.position });
        await handle(payload, page);
    };
    channel.onWs(record);
    channel.onRtc(record);
    return { page, seen };
}

/** Sends the moves over WS, one after another, and returns the messages that set out for them. */
async function sendMoves(page: EdgeOrderPage, moves: readonly number[]): Promise<readonly ALMessage[]> {
    const channel = page.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_MOVES);
    const from = page.sent.ws.length;
    for (const n of moves) {
        await channel.sendWs({ n });
    }
    return page.sent.ws.slice(from);
}

function movesOf(receiver: Receiver): readonly number[] {
    return receiver.seen.map((move) => move.n);
}

/** How much later than planned a visible page busy with long tasks runs the release wake. */
const WAKE_LATE_BY_MS = 1_500;

interface AroundLostMove {
    readonly first: ALMessage;
    readonly third: ALMessage;
    readonly thirdExpiresAtMs: number;
}

/** Alice sends 1 over WS, 2 that is lost, and 3 over RTC that lives 2 s: 3's own deadline ends the wait for 2. */
async function sendAroundLostMove(): Promise<AroundLostMove> {
    const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
    const [first] = await sendMoves(alice, [1, 2]);
    await alice.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_MOVES).sendRtc({ n: 3 }, { ttlMs: 2_000 });
    const [third] = alice.sent.rtc;
    return { first, third, thirdExpiresAtMs: third.constraints?.expiresAtMs ?? Number.NaN };
}

interface AroundTwoLostMoves {
    readonly first: ALMessage;
    readonly third: ALMessage;
    readonly fifth: ALMessage;
}

/** Alice sends 1 over WS, 2 and 4 that are lost, and 3 and 5 over RTC that live 2 s and 4 s. */
async function sendAroundTwoLostMoves(): Promise<AroundTwoLostMoves> {
    const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
    const channel = alice.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_MOVES);
    const [first] = await sendMoves(alice, [1, 2]);
    await channel.sendRtc({ n: 3 }, { ttlMs: 2_000 });
    await sendMoves(alice, [4]);
    await channel.sendRtc({ n: 5 }, { ttlMs: 4_000 });
    const [third, fifth] = alice.sent.rtc;
    return { first, third, fifth };
}

/** A listener or gap handler that runs this long on the page's clock. */
async function runForMs(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Page work that runs `ms` on the page's clock between a listener's turn and its stream's next one. The listener
 * starts it as it returns: the page's first read of its own clock after that is where the listener's turn ends.
 */
function runPageWorkAfterTurn(page: EdgeOrderPage, ms: number): void {
    page.afterNextOwnClockRead(() => vi.setSystemTime(Date.now() + ms));
}

/** Page work a listener awaits: it runs `ms` on the page's clock inside the listener's turn. */
async function runPageWorkInTurn(ms: number): Promise<void> {
    await Promise.resolve();
    vi.setSystemTime(Date.now() + ms);
}

function toGap(fromPosition: number, reason: string): ReturnType<typeof expect.objectContaining> {
    return expect.objectContaining({ kind: 'edge-order-gap', fromPosition, toPosition: fromPosition, reason });
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
});

afterEach(() => {
    vi.useRealTimers();
});

describe('edge order: a sender reload', () => {
    it('starts the reloaded page\'s stream at once, while the old page\'s stream still waits', async () => {
        const bob = createReceiver('bob-session');
        const beforeReload = createEdgeOrderPage({ sessionId: 'alice-session' });
        const [first, lost, third] = await sendMoves(beforeReload, [1, 2, 3]);
        await bob.page.deliver('ws', first);
        await bob.page.deliver('ws', third);
        expect(movesOf(bob)).toEqual([1]);

        // The reload keeps the session id and mints a new stream: its first message is position 1 again.
        const afterReload = createEdgeOrderPage({ sessionId: 'alice-session' });
        const [fourth, fifth] = await sendMoves(afterReload, [4, 5]);
        await bob.page.deliver('ws', fourth);
        await bob.page.deliver('ws', fifth);

        expect(movesOf(bob)).toEqual([1, 4, 5]);
        expect(bob.seen.map((move) => move.position)).toEqual([1, 1, 2]);
        expect(bob.seen[1].stream).not.toBe(bob.seen[0].stream);
        expect(readEdgeOrderDrops(bob.page)).toEqual([]);

        // The old stream was not closed by the new one: its missing message still takes its place when it arrives.
        await bob.page.deliver('ws', lost);
        expect(movesOf(bob)).toEqual([1, 4, 5, 2, 3]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([]);
    });

    it('gives up the old page\'s missing message when it can no longer arrive, without touching the new stream', async () => {
        const bob = createReceiver('bob-session');
        const beforeReload = createEdgeOrderPage({ sessionId: 'alice-session' });
        const [first, , third] = await sendMoves(beforeReload, [1, 2, 3]);
        await bob.page.deliver('ws', first);
        await bob.page.deliver('ws', third);
        const afterReload = createEdgeOrderPage({ sessionId: 'alice-session' });
        const [fourth] = await sendMoves(afterReload, [4]);
        await bob.page.deliver('ws', fourth);

        // Message 2 died with the old page. Message 3 is handed over just before its own deadline.
        await vi.advanceTimersByTimeAsync(30_000);
        const [fifth] = await sendMoves(afterReload, [5]);
        await bob.page.deliver('ws', fifth);

        expect(movesOf(bob)).toEqual([1, 4, 3, 5]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([
            expect.objectContaining({ kind: 'edge-order-gap', stream: bob.seen[0].stream, fromPosition: 2, toPosition: 2 })
        ]);
    });
});

describe('edge order: a stream that resumes after a long pause', () => {
    it('is still followed: a missing message is waited for as before, whatever the page did in between', async () => {
        const bob = createReceiver('bob-session');
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        const [first] = await sendMoves(alice, [1]);
        await bob.page.deliver('ws', first);

        // An hour passes. Bob's usage is read, and he hears a stream he did not know.
        await vi.advanceTimersByTimeAsync(3_600_000);
        bob.page.messages.readUsage();
        const [fromCarol] = await sendMoves(createEdgeOrderPage({ sessionId: 'carol-session' }), [31]);
        await bob.page.deliver('ws', fromCarol);

        // Alice's second message is lost and comes back at its retry, two seconds after her third arrived.
        const [second, third] = await sendMoves(alice, [2, 3]);
        await bob.page.deliver('ws', third);
        await vi.advanceTimersByTimeAsync(2_000);
        await bob.page.deliver('ws', second);

        expect(movesOf(bob)).toEqual([1, 31, 2, 3]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([]);
    });
});

describe('edge order: two tabs of one login', () => {
    it('hands each tab\'s messages over in that tab\'s order, whatever order the two streams arrive in', async () => {
        const bob = createReceiver('bob-session');
        const tabA = createEdgeOrderPage({ sessionId: 'alice-session' });
        const tabB = createEdgeOrderPage({ sessionId: 'alice-session' });
        const fromA = await sendMoves(tabA, [11, 12, 13]);
        const fromB = await sendMoves(tabB, [21, 22, 23]);

        // The two tabs share a sender id. Each stream is swapped in transit, and the two are interleaved.
        for (const message of [fromA[0], fromB[1], fromA[2], fromB[0], fromB[2], fromA[1]]) {
            await bob.page.deliver('ws', message);
        }

        expect(movesOf(bob)).toEqual([11, 21, 22, 23, 12, 13]);
        expect(movesOf(bob).filter((n) => n < 20)).toEqual([11, 12, 13]);
        expect(movesOf(bob).filter((n) => n > 20)).toEqual([21, 22, 23]);
        expect(new Set(bob.seen.map((move) => move.stream)).size).toBe(2);
        expect(readEdgeOrderDrops(bob.page)).toEqual([]);
    });

    it('does not let one tab\'s missing message hold the other tab\'s stream', async () => {
        const bob = createReceiver('bob-session');
        const tabA = createEdgeOrderPage({ sessionId: 'alice-session' });
        const tabB = createEdgeOrderPage({ sessionId: 'alice-session' });
        const fromA = await sendMoves(tabA, [11, 12, 13]);
        const fromB = await sendMoves(tabB, [21, 22]);

        await bob.page.deliver('ws', fromA[0]);
        await bob.page.deliver('ws', fromA[2]);
        await bob.page.deliver('ws', fromB[0]);
        await bob.page.deliver('ws', fromB[1]);

        expect(movesOf(bob)).toEqual([11, 21, 22]);
    });
});

describe('edge order: a receiver that joins mid-stream', () => {
    it('starts at once at its first message when the sender says nothing earlier can still arrive', async () => {
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        const channel = alice.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_MOVES);
        // The three moves before the join ended before the fourth was sent.
        for (const n of [1, 2, 3]) {
            (await channel.sendWs({ n })).cancel();
        }
        const afterJoin = await sendMoves(alice, [4, 5]);
        const joiner = createReceiver('joiner-session');

        await joiner.page.deliver('ws', afterJoin[0]);
        expect(movesOf(joiner)).toEqual([4]);
        await joiner.page.deliver('ws', afterJoin[1]);

        expect(joiner.seen.map((move) => [move.n, move.position])).toEqual([[4, 4], [5, 5]]);
        expect(readEdgeOrderDrops(joiner.page)).toEqual([]);
    });

    it('starts when its entry window ends, and hands over what reaches it from then on, in order', async () => {
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        // Moves 1 to 3 went to the room before the joiner was in it, and are still open at the sender.
        await sendMoves(alice, [1, 2, 3]);
        const afterJoin = await sendMoves(alice, [4, 5, 6, 7]);
        const joiner = createReceiver('joiner-session');

        // The joiner's first two arrive swapped: an earlier message can still come, so it waits its window.
        await joiner.page.deliver('ws', afterJoin[1]);
        await joiner.page.deliver('ws', afterJoin[0]);
        await vi.advanceTimersByTimeAsync(499);
        expect(movesOf(joiner)).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        expect(movesOf(joiner)).toEqual([4, 5]);

        await joiner.page.deliver('ws', afterJoin[3]);
        await joiner.page.deliver('ws', afterJoin[2]);

        expect(movesOf(joiner)).toEqual([4, 5, 6, 7]);
        // It entered at the lowest message it held: what came before its entry is no gap.
        expect(readEdgeOrderDrops(joiner.page)).toEqual([]);
    });

    it('drops as late, and counts, a message from before its entry that reaches it afterwards', async () => {
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        const [, , third, fourth] = await sendMoves(alice, [1, 2, 3, 4]);
        const joiner = createReceiver('joiner-session');
        await joiner.page.deliver('ws', fourth);
        await vi.advanceTimersByTimeAsync(500);

        await joiner.page.deliver('ws', third);

        expect(movesOf(joiner)).toEqual([4]);
        expect(readEdgeOrderDrops(joiner.page)).toEqual([
            expect.objectContaining({ kind: 'edge-order-arrival', outcome: 'late', position: 3 })
        ]);
        expect(joiner.page.messages.readUsage().edgeOrder.lateDrops).toBe(1);
    });
});

describe('edge order: hand-over, one stream at a time', () => {
    it('goes on handing over a stream that arrives over the other carrier while one stream\'s listener never settles', async () => {
        const bob = createReceiver('bob-session', (move) => move.n === 1 ? new Promise<void>(() => {}) : undefined);
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        const carol = createEdgeOrderPage({ sessionId: 'carol-session' });
        const fromAlice = await sendMoves(alice, [1]);
        const fromCarol = await sendMoves(carol, [31, 32]);

        // Alice's message arrives over WS and its listener hangs: that arrival's hand-over never settles, and with
        // it the WS lane, as for a listener of any channel. Carol's stream arrives over RTC.
        void bob.page.deliver('ws', fromAlice[0]);
        await bob.page.deliver('rtc', fromCarol[0]);
        await bob.page.deliver('rtc', fromCarol[1]);

        expect([...movesOf(bob)].sort((left, right) => left - right)).toEqual([1, 31, 32]);
        expect(movesOf(bob).filter((n) => n > 30)).toEqual([31, 32]);
    });

    it('does not hand over a message whose deadline passed while it waited behind its stream\'s listener', async () => {
        const release = Promise.withResolvers<void>();
        const bob = createReceiver('bob-session', async (move) => {
            if (move.n === 1) {
                await release.promise;
            }
        });
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        const channel = alice.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_MOVES);
        await channel.sendWs({ n: 1 });
        await channel.sendRtc({ n: 2 }, { ttlMs: 2_000 });
        await channel.sendRtc({ n: 3 });
        const delivered = [
            bob.page.deliver('ws', alice.sent.ws[0]),
            bob.page.deliver('rtc', alice.sent.rtc[0]),
            bob.page.deliver('rtc', alice.sent.rtc[1])
        ];

        // The sorter released message 2 in time, but the listener of message 1 runs for three seconds.
        await vi.advanceTimersByTimeAsync(3_000);
        release.resolve();
        await Promise.all(delivered);

        expect(movesOf(bob)).toEqual([1, 3]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([toGap(2, 'held-message-expired')]);
        expect(bob.page.messages.readUsage().edgeOrder.gaps).toBe(1);
    });

    it('measures a listener\'s run on the page\'s own clock: a server clock that steps back during it moves no turn earlier', async () => {
        const release = Promise.withResolvers<void>();
        const bob = createReceiver('bob-session', async (move) => {
            if (move.n === 1) {
                await release.promise;
            }
        });
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        const channel = alice.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_MOVES);
        await channel.sendWs({ n: 1 });
        await channel.sendRtc({ n: 2 }, { ttlMs: 2_000 });
        const delivered = [bob.page.deliver('ws', alice.sent.ws[0]), bob.page.deliver('rtc', alice.sent.rtc[0])];

        // The listener of 1 runs 2 500 ms, past 2's deadline; meanwhile a refresh steps the connect's clock back 5 s.
        await vi.advanceTimersByTimeAsync(2_500);
        bob.page.stepServerClock(-5_000);
        release.resolve();
        await Promise.all(delivered);

        expect(movesOf(bob)).toEqual([1]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([toGap(2, 'held-message-expired')]);
    });

    it('counts page work that runs between a stream\'s turns', async () => {
        const release = Promise.withResolvers<void>();
        const bob = createReceiver('bob-session', async (move, page) => {
            if (move.n === 1) {
                await release.promise;
                runPageWorkAfterTurn(page, 3_000);
            }
        });
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        const channel = alice.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_MOVES);
        await channel.sendWs({ n: 1 });
        await channel.sendWs({ n: 2 }, { ttlMs: 2_000 });
        const delivered = [bob.page.deliver('ws', alice.sent.ws[0]), bob.page.deliver('ws', alice.sent.ws[1])];
        await settleTurns();

        // Both arrived at 1 000 000, and no timer is involved: 1's listener returns at once, and the page then works
        // 3 s before 2's turn, past its deadline.
        release.resolve();
        await Promise.all(delivered);
        await settleTurns();

        expect(movesOf(bob)).toEqual([1]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([toGap(2, 'held-message-expired')]);
    });

    it('hands over a message that waited behind nothing after the server clock stepped back while the stream was idle', async () => {
        const bob = createReceiver('bob-session');
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        const channel = alice.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_MOVES);
        await channel.sendWs({ n: 1 });
        await bob.page.deliver('ws', alice.sent.ws[0]);

        // 1's listener ended at 1 000 000; a refresh then steps both pages' server clocks back 50 ms.
        bob.page.stepServerClock(-50);
        alice.stepServerClock(-50);
        await channel.sendWs({ n: 2 }, { ttlMs: 30 });
        await bob.page.deliver('ws', alice.sent.ws[1]);

        expect(alice.sent.ws[1].constraints?.expiresAtMs).toBe(999_980);
        expect(movesOf(bob)).toEqual([1, 2]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([]);
    });

    it.each(['between the turns', 'inside the listener'])(
        'judges a turn decided after a step back by the stepped clock when the page work before it runs %s',
        async (where) => {
            const release = Promise.withResolvers<void>();
            const bob = createReceiver('bob-session', async (move, page) => {
                if (move.n !== 1) {
                    return;
                }
                await release.promise;
                if (where === 'inside the listener') {
                    await runPageWorkInTurn(300);
                    return;
                }
                runPageWorkAfterTurn(page, 300);
            });
            const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
            const channel = alice.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_MOVES);
            await channel.sendWs({ n: 1 });
            const deliveredFirst = bob.page.deliver('ws', alice.sent.ws[0]);
            await settleTurns();

            // While 1's listener runs, both server clocks step back 1 s; 2 lives 500 ms and arrives at 999 000.
            bob.page.stepServerClock(-1_000);
            alice.stepServerClock(-1_000);
            await channel.sendWs({ n: 2 }, { ttlMs: 500 });
            const deliveredSecond = bob.page.deliver('ws', alice.sent.ws[1]);
            await settleTurns();
            // 1's listener ends 10 ms on, then the page works 300 ms: 2's turn starts at 999 310 on the stepped clock.
            vi.setSystemTime(Date.now() + 10);
            release.resolve();
            await Promise.all([deliveredFirst, deliveredSecond]);
            await settleTurns();

            expect(movesOf(bob)).toEqual([1, 2]);
            expect(readEdgeOrderDrops(bob.page)).toEqual([]);
        }
    );

    it('hands over a message whose release wake ran past its deadline, as the wake on time would have', async () => {
        const bob = createReceiver('bob-session');
        const late = await sendAroundLostMove();
        await bob.page.deliver('ws', late.first);
        await bob.page.deliver('rtc', late.third);

        // The page is busy: the wake planned just before 3's deadline runs 1 500 ms late.
        vi.setSystemTime(Date.now() + WAKE_LATE_BY_MS);
        await vi.advanceTimersByTimeAsync(late.thirdExpiresAtMs - 1 + WAKE_LATE_BY_MS - Date.now());

        expect(movesOf(bob)).toEqual([1, 3]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([toGap(2, 'held-message-deadline')]);
    });

    it.each([
        { behindListenerMs: 0, moves: [1, 3], expired: [] },
        { behindListenerMs: 1, moves: [1], expired: [expect.objectContaining({ fromPosition: 3, reason: 'held-message-expired' })] }
    ])(
        'forgives a late wake only its lateness: the listener before ends $behindListenerMs ms past the planned turn',
        async ({ behindListenerMs, moves, expired }) => {
            const release = Promise.withResolvers<void>();
            const bob = createReceiver('bob-session', async (move) => {
                if (move.n === 1) {
                    await release.promise;
                }
            });
            const late = await sendAroundLostMove();
            const deliveredFirst = bob.page.deliver('ws', late.first);
            await bob.page.deliver('rtc', late.third);

            // The listener of 1 ends this long after the instant 3's turn is planned for, 1 ms before 3's deadline.
            vi.setSystemTime(late.thirdExpiresAtMs - 1 + behindListenerMs);
            release.resolve();
            await deliveredFirst;
            // The wake then runs late: its lateness is forgiven, the listener's run time is not.
            vi.setSystemTime(Date.now() + WAKE_LATE_BY_MS);
            await vi.advanceTimersByTimeAsync(10_000);

            expect(movesOf(bob)).toEqual(moves);
            expect(readEdgeOrderDrops(bob.page)).toEqual([
                toGap(2, 'held-message-deadline'),
                ...expired
            ]);
        }
    );

    it.each([0, 5_000])('charges a listener only its own run time when one wake %i ms late releases two messages', async (lateByMs) => {
        const bob = createReceiver('bob-session', async (move) => {
            if (move.n === 3) {
                await runForMs(1);
            }
        });
        const moves = await sendAroundTwoLostMoves();
        await bob.page.deliver('ws', moves.first);
        await bob.page.deliver('rtc', moves.third);
        await bob.page.deliver('rtc', moves.fifth);

        // The wakes are planned for 1 001 999 and 1 003 999; late, one wake decides both. On the planned timeline
        // 3's listener runs from 1 001 999 to 1 002 000, long before 5's turn.
        vi.setSystemTime(Date.now() + lateByMs);
        await vi.advanceTimersByTimeAsync(10_000);

        expect(movesOf(bob)).toEqual([1, 3, 5]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([toGap(2, 'held-message-deadline'), toGap(4, 'held-message-deadline')]);
    });

    it.each([0, 5_000])('counts a slow gap handler like a slow listener when the wake is %i ms late', async (lateByMs) => {
        const bob = createReceiver('bob-session', () => {}, async () => await runForMs(1));
        const late = await sendAroundLostMove();
        await bob.page.deliver('ws', late.first);
        await bob.page.deliver('rtc', late.third);

        // Gap 2 is decided 1 ms before 3's deadline, and its handler runs that 1 ms: 3's turn comes at its deadline.
        vi.setSystemTime(Date.now() + lateByMs);
        await vi.advanceTimersByTimeAsync(10_000);

        expect(movesOf(bob)).toEqual([1]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([toGap(2, 'held-message-deadline'), toGap(3, 'held-message-expired')]);
    });

    it.each(['on time', 'late'])('expires a message behind a long listener as on time when the wake runs %s', async (wake) => {
        const release = Promise.withResolvers<void>();
        const bob = createReceiver('bob-session', async (move) => {
            if (move.n === 1) {
                await release.promise;
            }
        });
        const late = await sendAroundLostMove();
        const deliveredFirst = bob.page.deliver('ws', late.first);
        await bob.page.deliver('rtc', late.third);
        if (wake === 'on time') {
            await vi.advanceTimersByTimeAsync(late.thirdExpiresAtMs - 1 - Date.now());
        }

        // The listener of 1 runs 3 s, past 3's deadline at 1 002 000; a late wake runs 3 s late, once it has finished.
        vi.setSystemTime(1_003_000);
        release.resolve();
        await deliveredFirst;
        await vi.advanceTimersByTimeAsync(10_000);

        expect(movesOf(bob)).toEqual([1]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([toGap(2, 'held-message-deadline'), toGap(3, 'held-message-expired')]);
    });

    it.each([0, 90])(
        'expires a message behind a slow listener as on time when the wake that releases both runs %i ms late and the app disconnects',
        async (lateByMs) => {
            const release = Promise.withResolvers<void>();
            const bob = createReceiver('bob-session', async (move) => {
                if (move.n === 3) {
                    await release.promise;
                }
            });
            // Alice sends 1 over WS, 2 that is lost, then 3 that lives 30 s and 4 that lives 2 s over RTC.
            const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
            const channel = alice.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_MOVES);
            const [first] = await sendMoves(alice, [1, 2]);
            await channel.sendRtc({ n: 3 }, { ttlMs: 30_000 });
            await channel.sendRtc({ n: 4 }, { ttlMs: 2_000 });
            const [third, fourth] = alice.sent.rtc;
            await bob.page.deliver('ws', first);
            await bob.page.deliver('rtc', third);
            await bob.page.deliver('rtc', fourth);
            const releaseAtMs = (fourth.constraints?.expiresAtMs ?? Number.NaN) - 1;

            // The wake planned for 1 ms before 4's deadline releases 3 and 4, and 3's listener runs 60 ms from when
            // it runs. The application disconnects 100 ms after the planned instant: after the listener on time,
            // during it when late, so the listener's run ends after the connect's clock.
            vi.setSystemTime(Date.now() + lateByMs);
            await vi.advanceTimersByTimeAsync(releaseAtMs + lateByMs - Date.now());
            const listenerEndsAtMs = Date.now() + 60;
            const disconnectAtMs = releaseAtMs + 100;
            const endListener = async () => {
                vi.setSystemTime(listenerEndsAtMs);
                release.resolve();
                await settleTurns();
            };
            const disconnect = () => {
                vi.setSystemTime(disconnectAtMs);
                bob.page.detach();
            };
            if (listenerEndsAtMs < disconnectAtMs) {
                await endListener();
                disconnect();
            }
            else {
                disconnect();
                await endListener();
            }

            expect(movesOf(bob)).toEqual([1, 3]);
            expect(readEdgeOrderDrops(bob.page)).toEqual([toGap(2, 'held-message-deadline'), toGap(4, 'held-message-expired')]);
        }
    );

    it.each([
        { otherStreams: 511, third: [], expired: [toGap(3, 'held-message-expired')] },
        { otherStreams: 512, third: [3], expired: [] }
    ])(
        'keeps a stream\'s timeline until $otherStreams other streams\' turns end after its own',
        async ({ otherStreams, third, expired }) => {
            const aliceListener = Promise.withResolvers<void>();
            const otherListeners = Promise.withResolvers<void>();
            let firstMoves = 0;
            const bob = createReceiver('bob-session', async (move) => {
                if (move.n === 1) {
                    firstMoves += 1;
                    await (firstMoves === 1 ? aliceListener.promise : otherListeners.promise);
                }
            });
            const late = await sendAroundLostMove();
            const deliveredFirst = bob.page.deliver('ws', late.first);
            await bob.page.deliver('rtc', late.third);
            // Other senders' first moves, each its own stream, whose listeners are still running.
            const deliveredOthers = Array.from({ length: otherStreams }, async (_, index) =>
                await bob.page.deliver('ws', {
                    ...late.first,
                    id: { ...late.first.id, senderId: `other-session-${index}`, msgId: crypto.randomUUID() }
                }));
            // Every other stream is in before 3's wake is due, so no arrival at the stream cap settles that wake.
            await settleTurns();

            // Alice's listener of 1 ends at 3's deadline, past the instant 3's turn is planned for; then the others end.
            vi.setSystemTime(late.thirdExpiresAtMs);
            aliceListener.resolve();
            await deliveredFirst;
            otherListeners.resolve();
            await Promise.all(deliveredOthers);
            vi.setSystemTime(Date.now() + WAKE_LATE_BY_MS);
            await vi.advanceTimersByTimeAsync(10_000);

            // Within the 512 streams whose turns ended last, 3's turn starts where 1's ended; past them, at its plan.
            expect(movesOf(bob).filter((n) => n === 3)).toEqual(third);
            expect(readEdgeOrderDrops(bob.page)).toEqual([toGap(2, 'held-message-deadline'), ...expired]);
        }
    );

    it('keeps a stream\'s timeline by where its latest turn ended, not its first', async () => {
        const aliceListener = Promise.withResolvers<void>();
        const lastOtherListener = Promise.withResolvers<void>();
        let firstMoves = 0;
        const bob = createReceiver('bob-session', async (move) => {
            if (move.n === 2) {
                await aliceListener.promise;
            }
            if (move.n === 1 && ++firstMoves === 513) {
                await lastOtherListener.promise;
            }
        });
        // Alice sends 1 and 2 over WS, 3 that is lost, and 4 over RTC that lives 2 s.
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        const [first, second] = await sendMoves(alice, [1, 2, 3]);
        await alice.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_MOVES).sendRtc({ n: 4 }, { ttlMs: 2_000 });
        const [fourth] = alice.sent.rtc;
        await bob.page.deliver('ws', first);
        await bob.page.deliver('rtc', fourth);
        // Alice's first turn has ended; then 511 other streams' turns end, and one more stream's listener runs on.
        const deliveredOthers = Array.from({ length: 512 }, async (_, index) =>
            await bob.page.deliver('ws', {
                ...first,
                id: { ...first.id, senderId: `other-session-${index}`, msgId: crypto.randomUUID() }
            }));
        const deliveredSecond = bob.page.deliver('ws', second);
        await settleTurns();

        // Alice's listener of 2 ends at 4's deadline, past the instant 4's turn is planned for; then the last other
        // stream's turn ends, after hers.
        vi.setSystemTime(fourth.constraints?.expiresAtMs ?? Number.NaN);
        aliceListener.resolve();
        await deliveredSecond;
        lastOtherListener.resolve();
        await Promise.all(deliveredOthers);
        vi.setSystemTime(Date.now() + WAKE_LATE_BY_MS);
        await vi.advanceTimersByTimeAsync(10_000);

        // Alice's turn ended second most recently: her timeline is kept, and 4's turn starts where 2's ended.
        expect(movesOf(bob).filter((n) => n !== 1)).toEqual([2]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([toGap(3, 'held-message-deadline'), toGap(4, 'held-message-expired')]);
    });

    it('keeps one stream\'s messages one at a time, each listener finished before the next starts', async () => {
        const steps: string[] = [];
        const release = Promise.withResolvers<void>();
        const bob = createReceiver('bob-session', async (move) => {
            steps.push(`start ${move.n}`);
            if (move.n === 1) {
                await release.promise;
            }
            steps.push(`end ${move.n}`);
        });
        const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
        const [first, second] = await sendMoves(alice, [1, 2]);

        const delivered = [bob.page.deliver('ws', first), bob.page.deliver('rtc', second)];
        await vi.advanceTimersByTimeAsync(0);
        expect(steps).toEqual(['start 1']);

        release.resolve();
        await Promise.all(delivered);
        expect(steps).toEqual(['start 1', 'end 1', 'start 2', 'end 2']);
    });
});

describe('edge order: a disconnect while a release wake is due', () => {
    it('hands over what the due wake would have before it drops what is held, while the clock can be read', async () => {
        const bob = createReceiver('bob-session');
        const late = await sendAroundLostMove();
        await bob.page.deliver('ws', late.first);
        await bob.page.deliver('rtc', late.third);

        // The wake planned just before 3's deadline is due and has not run when the connect goes.
        vi.setSystemTime(Date.now() + 5_000);
        bob.page.detach();
        await settleTurns();

        expect(movesOf(bob)).toEqual([1, 3]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([toGap(2, 'held-message-deadline')]);
        bob.page.reconnect();
        expect(bob.page.messages.readUsage().edgeOrder).toMatchObject({ heldMessages: 0, heldDropped: 0 });
    });

    it('expires a message behind a listener that ran past its deadline as on time when the wake has not run at a disconnect', async () => {
        const release = Promise.withResolvers<void>();
        const bob = createReceiver('bob-session', async (move) => {
            if (move.n === 1) {
                await release.promise;
            }
        });
        const late = await sendAroundLostMove();
        const deliveredFirst = bob.page.deliver('ws', late.first);
        await bob.page.deliver('rtc', late.third);

        // The listener of 1 ends 200 ms past 3's deadline; the connect goes 500 ms past it, ending its clock.
        vi.setSystemTime(late.thirdExpiresAtMs + 200);
        release.resolve();
        await deliveredFirst;
        await settleTurns();
        vi.setSystemTime(late.thirdExpiresAtMs + 500);
        bob.page.detach();
        await settleTurns();

        expect(movesOf(bob)).toEqual([1]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([toGap(2, 'held-message-deadline'), toGap(3, 'held-message-expired')]);
    });

    it.each([
        // Listener 2 starts 100 ms before 4's deadline and runs 10 s past it, across the clock's end: 4 expires behind it.
        { listenerOneEndsPastDeadlineMs: -100, moves: [1, 2], expired: [toGap(4, 'held-message-expired')] },
        // Listener 1 already ends past 4's deadline: 4 expires behind it, whatever listener 2 does.
        { listenerOneEndsPastDeadlineMs: 200, moves: [1, 2], expired: [toGap(4, 'held-message-expired')] }
    ])(
        'counts a listener run that spans the clock\'s end before a turn that starts once it is gone: listener 1 ends $listenerOneEndsPastDeadlineMs ms past 4\'s deadline',
        async ({ listenerOneEndsPastDeadlineMs, moves, expired }) => {
            const listeners = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
            const bob = createReceiver('bob-session', async (move) => {
                await listeners[move.n - 1]?.promise;
            });
            // Alice sends 1 and 2 over WS, 3 that is lost, and 4 over RTC that lives 2 s.
            const alice = createEdgeOrderPage({ sessionId: 'alice-session' });
            const [first, second] = await sendMoves(alice, [1, 2, 3]);
            await alice.messages.room<EdgeOrderTestMove>(EDGE_ORDER_TEST_MOVES).sendRtc({ n: 4 }, { ttlMs: 2_000 });
            const [fourth] = alice.sent.rtc;
            const deadlineMs = fourth.constraints?.expiresAtMs ?? Number.NaN;
            const delivered = [bob.page.deliver('ws', first), bob.page.deliver('ws', second)];
            await bob.page.deliver('rtc', fourth);

            // Listener 1 ends while the clock can be read; listener 2 then runs on. The wake planned for 1 ms
            // before 4's deadline runs late, while 2's listener runs: it decides gap 3 and 4 for that instant.
            vi.setSystemTime(deadlineMs + listenerOneEndsPastDeadlineMs);
            listeners[0].resolve();
            await settleTurns();
            await vi.advanceTimersByTimeAsync(10_000);
            // The connect goes before listener 2 ends, and its clock with it. 2's run is measured on the page's own
            // clock all the same, so 4's turn starts where listener 2 ended, 10 s on.
            bob.page.detach();
            listeners[1].resolve();
            await Promise.all(delivered);
            await settleTurns();

            expect(movesOf(bob)).toEqual(moves);
            expect(readEdgeOrderDrops(bob.page)).toEqual([toGap(3, 'held-message-deadline'), ...expired]);
        }
    );

    it.each([
        // 3 is handed over 1 499 ms past its deadline, within the 1 500 ms the wake ran late.
        { handlerRunsMs: 0, moves: [1, 3], expired: [] },
        { handlerRunsMs: 1, moves: [1], expired: [toGap(3, 'held-message-expired')] }
    ])(
        'judges a turn that starts once the clock is gone on the planned timeline: gap 2\'s handler runs $handlerRunsMs ms across the clock\'s end',
        async ({ handlerRunsMs, moves, expired }) => {
            const handler = Promise.withResolvers<void>();
            const bob = createReceiver('bob-session', () => {}, async () => await handler.promise);
            const late = await sendAroundLostMove();
            await bob.page.deliver('ws', late.first);
            await bob.page.deliver('rtc', late.third);

            // The wake planned for 1 ms before 3's deadline runs 1 500 ms late: it decides gap 2 and 3 for its
            // planned instant, and gap 2's handler starts.
            vi.setSystemTime(Date.now() + WAKE_LATE_BY_MS);
            await vi.advanceTimersByTimeAsync(late.thirdExpiresAtMs - 1 + WAKE_LATE_BY_MS - Date.now());
            // The connect goes while the handler runs, and its clock with it; 3's turn starts once it is gone.
            bob.page.detach();
            vi.setSystemTime(Date.now() + handlerRunsMs);
            handler.resolve();
            await settleTurns();

            expect(movesOf(bob)).toEqual(moves);
            expect(readEdgeOrderDrops(bob.page)).toEqual([toGap(2, 'held-message-deadline'), ...expired]);
        }
    );

    it('drops what is held as it stands when the connect\'s clock is already gone', async () => {
        const bob = createReceiver('bob-session');
        const late = await sendAroundLostMove();
        await bob.page.deliver('ws', late.first);
        await bob.page.deliver('rtc', late.third);

        vi.setSystemTime(Date.now() + 5_000);
        await bob.page.endClock();
        bob.page.detach();
        await settleTurns();

        expect(movesOf(bob)).toEqual([1]);
        expect(readEdgeOrderDrops(bob.page)).toEqual([
            expect.objectContaining({ kind: 'edge-order-held-dropped', count: 1 })
        ]);
    });
});
