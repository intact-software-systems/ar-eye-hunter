import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import { createLossyLink } from './ws-queue-box-server-lossy-link-fixture.ts';

describe('the WS server releases a browser origin\'s held WS-leg copy whose carrier prior the release passed', () => {
    // A real origin and the real WS server, over a wire that only loses frames. chat-3 and chat-5 share one
    // supersedence key, so at chat-5's send chat-3 is no longer awaited; chat-4 ended unsent. Both held copies name
    // chat-2, which arrives on its second repair. Before the fix the release delivered chat-3 and kept chat-5, the
    // newest value of the key, held behind a position the track had passed, for as long as the origin kept sending.
    it('delivers the newer copy of a key after the older one when both name the WS send the gap closes on', async () => {
        const link = await createLossyLink({ 'chat-2': 2, 'chat-4': Number.POSITIVE_INFINITY }, []);
        await link.send(1);
        await link.send(2);
        await link.send(3, { supersedenceKey: 'K' });
        await link.send(4, { ttlMs: 300 });
        await link.run(500);
        await link.send(5, { supersedenceKey: 'K' });

        expect(link.carrierPriorSeqs()).toMatchObject({ 'chat-3': 2, 'chat-5': 2 });
        await expect.poll(link.receivedByPeer, { timeout: 8_000, interval: 50 })
            .toEqual(['chat-1', 'chat-2', 'chat-3', 'chat-5']);
    }, 20_000);

    // Receipted sends. The server confirms 4, which names 3; 3 is lost until it ends. 5 then names 2: the origin awaits
    // neither 3 nor 4. Before this release the server delivered 5 and let the stored 4 go.
    it('delivers a stored copy whose WS send ended before the copy released past it, and keeps the track', async () => {
        const link = await createLossyLink({ 'chat-2': Number.POSITIVE_INFINITY, 'chat-3': Number.POSITIVE_INFINITY }, []);
        await link.send(1, { ack: 'receiver' });
        await link.runUntilConfirmed('chat-1');
        await link.send(2, { ack: 'receiver' });
        await link.withStoppedClock(async () => {
            await link.send(3, { ack: 'receiver', ttlMs: 900 });
            await link.send(4, { ack: 'receiver' });
        });
        await link.run(1_200);
        await link.runUntilConfirmed('chat-4');
        await link.send(5, { ack: 'receiver' });
        link.heal('chat-2');

        expect(link.carrierPriorSeqs()).toMatchObject({ 'chat-4': 3, 'chat-5': 2 });
        await expect.poll(link.receivedByPeer, { timeout: 8_000, interval: 50 })
            .toEqual(['chat-1', 'chat-2', 'chat-4', 'chat-5']);
        await link.send(6, { ack: 'receiver' });
        await link.send(7, { ack: 'receiver' });
        await expect.poll(link.receivedByPeer, { timeout: 8_000, interval: 50 })
            .toEqual(['chat-1', 'chat-2', 'chat-4', 'chat-5', 'chat-6', 'chat-7']);
    }, 30_000);

    // As above, but 2 arrives at once and the server confirms it, so 5's walk passes it too and names 0. The server reads
    // that prior no lower than its position 2 when 5 arrives, so the arrival releases 4 first.
    it('delivers a stored copy whose WS send ended before an arriving copy that passes it, and keeps the track', async () => {
        const link = await createLossyLink({ 'chat-3': Number.POSITIVE_INFINITY }, []);
        await link.send(1, { ack: 'receiver' });
        await link.runUntilConfirmed('chat-1');
        await link.send(2, { ack: 'receiver' });
        await link.runUntilConfirmed('chat-2');
        await link.withStoppedClock(async () => {
            await link.send(3, { ack: 'receiver', ttlMs: 900 });
            await link.send(4, { ack: 'receiver' });
        });
        await link.run(1_200);
        await link.runUntilConfirmed('chat-4');
        await link.send(5, { ack: 'receiver' });

        expect(link.carrierPriorSeqs()).toMatchObject({ 'chat-4': 3, 'chat-5': 0 });
        await expect.poll(link.receivedByPeer, { timeout: 8_000, interval: 50 })
            .toEqual(['chat-1', 'chat-2', 'chat-4', 'chat-5']);
        await link.send(6, { ack: 'receiver' });
        await link.send(7, { ack: 'receiver' });
        await expect.poll(link.receivedByPeer, { timeout: 8_000, interval: 50 })
            .toEqual(['chat-1', 'chat-2', 'chat-4', 'chat-5', 'chat-6', 'chat-7']);
    }, 30_000);

    // chat-2 is lost until chat-7 is stored. chat-3 and chat-7 share a key; chat-4 ends unsent; the server confirms
    // chat-5, which names chat-4. chat-6 names chat-3, so chat-7's arrival deletes chat-3's slot and chat-6 waits on
    // chat-2. chat-2's release passes chat-3 and releases the stored chat-5 at chat-2. Released at chat-3 instead, chat-5
    // waited on a sequence no delivery completes and the track stopped at chat-2; on main chat-5 was let go. chat-8
    // follows a second later: the server's track-rate limit refuses a copy sent at once after the repairs.
    it('delivers a stored copy released past a slot a newer copy of its key deleted, and keeps the track', async () => {
        const link = await createLossyLink({ 'chat-2': Number.POSITIVE_INFINITY, 'chat-4': Number.POSITIVE_INFINITY }, []);
        await link.send(1);
        await link.send(2);
        await link.send(3, { supersedenceKey: 'K' });
        await link.withStoppedClock(async () => {
            await link.send(4, { ttlMs: 300 });
            await link.send(5, { ack: 'receiver' });
        });
        await link.run(700);
        await link.runUntilConfirmed('chat-5');
        await link.send(6);
        await link.send(7, { supersedenceKey: 'K' });
        await link.run(300);
        link.heal('chat-2');

        expect(link.carrierPriorSeqs()).toMatchObject({ 'chat-5': 4, 'chat-6': 3, 'chat-7': 6 });
        await expect.poll(link.receivedByPeer, { timeout: 8_000, interval: 50 })
            .toEqual(['chat-1', 'chat-2', 'chat-5', 'chat-6', 'chat-7']);
        await link.run(1_000);
        await link.send(8);
        await expect.poll(link.receivedByPeer, { timeout: 8_000, interval: 50 })
            .toEqual(['chat-1', 'chat-2', 'chat-5', 'chat-6', 'chat-7', 'chat-8']);
    }, 30_000);

    // Every send receipted, and chat-3's receipt lost. chat-7 replaces chat-3, so the origin's walk passes chat-3, the
    // ended chat-4 and the confirmed chat-5 and chat-6, and chat-7 names chat-2. The release is the one above.
    it('delivers a stored copy released past a deleted slot whose replacing copy names the sequence below it', async () => {
        const link = await createLossyLink({ 'chat-2': Number.POSITIVE_INFINITY, 'chat-4': Number.POSITIVE_INFINITY }, ['chat-3']);
        const receipted = { ack: 'receiver' } as const;
        await link.send(1, receipted);
        await link.runUntilConfirmed('chat-1');
        await link.send(2, receipted);
        await link.send(3, { ...receipted, supersedenceKey: 'K' });
        await link.withStoppedClock(async () => {
            await link.send(4, { ...receipted, ttlMs: 300 });
            await link.send(5, receipted);
        });
        await link.run(700);
        await link.runUntilConfirmed('chat-5');
        await link.send(6, receipted);
        await link.runUntilConfirmed('chat-6');
        await link.send(7, { ...receipted, supersedenceKey: 'K' });
        await link.run(400);
        link.heal('chat-2');

        expect(link.carrierPriorSeqs()).toMatchObject({ 'chat-6': 3, 'chat-7': 2 });
        await expect.poll(link.receivedByPeer, { timeout: 8_000, interval: 50 })
            .toEqual(['chat-1', 'chat-2', 'chat-5', 'chat-6', 'chat-7']);
        await link.run(1_000);
        await link.send(8, receipted);
        await expect.poll(link.receivedByPeer, { timeout: 8_000, interval: 50 })
            .toEqual(['chat-1', 'chat-2', 'chat-5', 'chat-6', 'chat-7', 'chat-8']);
    }, 30_000);
});

// Receipted sends; chat-3 is lost until it ends, so the origin's walk names it for chat-4 and chat-5, both confirmed, and
// chat-2 for chat-6 (in the release form, where chat-2 is lost until healed) or 0 (in the arrival form). chat-6's
// release or arrival releases the stored chat-4 and chat-5 in one commit, each by its own work row. The server claims
// one commit's rows in work-key order, and a release row's work key holds the track key, hashed past 35 characters: on
// `chat1` and `chat3` chat-5's delivery is read before chat-4's completes, while chat-5's slot still waits on chat-3,
// which has no stored slot and which the track's position has passed. On `chat` and `chat2` chat-4's comes first.
describe.concurrent('the WS server delivers two stored copies that name one ended WS send', () => {
    it.for([
        { form: 'release', orderingKey: 'chat' },
        { form: 'release', orderingKey: 'chat1' },
        { form: 'release', orderingKey: 'chat2' },
        { form: 'release', orderingKey: 'chat3' },
        { form: 'arrival', orderingKey: 'chat' },
        { form: 'arrival', orderingKey: 'chat1' },
        { form: 'arrival', orderingKey: 'chat2' },
        { form: 'arrival', orderingKey: 'chat3' }
    ])(
        'delivers both and keeps the track at a copy\'s $form, on the ordering key $orderingKey',
        { timeout: 30_000 },
        async ({ form, orderingKey }, { expect, onTestFinished }) => {
            const losses = { ...(form === 'release' ? { 'chat-2': Number.POSITIVE_INFINITY } : {}), 'chat-3': Number.POSITIVE_INFINITY };
            const link = await createLossyLink(losses, [], { orderingKey, onTestFinished });
            const receipted = { ack: 'receiver' } as const;
            await link.send(1, receipted);
            await link.runUntilConfirmed('chat-1');
            await link.send(2, receipted);
            if (form === 'arrival') {
                await link.runUntilConfirmed('chat-2');
            }
            await link.withStoppedClock(async () => {
                await link.send(3, { ...receipted, ttlMs: 1_500 });
                await link.send(4, receipted);
                await link.runUntilConfirmed('chat-4');
                await link.send(5, receipted);
            });
            await link.run(1_900);
            await link.runUntilConfirmed('chat-5');
            await link.send(6, receipted);
            await link.run(400);
            link.heal('chat-2');
            await link.run(3_500);
            await link.send(7, receipted);
            await link.run(1_200);
            await link.send(8, receipted);

            expect(link.carrierPriorSeqs()).toMatchObject({ 'chat-4': 3, 'chat-5': 3, 'chat-6': form === 'release' ? 2 : 0 });
            await expect.poll(link.receivedByPeer, { timeout: 8_000, interval: 50 })
                .toEqual(['chat-1', 'chat-2', 'chat-4', 'chat-5', 'chat-6', 'chat-7', 'chat-8']);
        }
    );
});

// Receipted sends. chat-2 is held on the wire; chat-3 and chat-5 are lost until they end, so chat-4 names chat-3, chat-6
// names chat-5, and chat-7, sent once the server confirmed chat-4 and chat-6, names chat-2. chat-2 reaches the server
// a few milliseconds before chat-4 expires, so chat-4 is released and expires before its row runs; at 15 ms or more it
// is delivered first. Either way chat-6 and every later copy are delivered. Several leads run at once: the window between
// the release's commit and chat-4's dispatch depends on the server's load. They start apart, so that no case's busy wait
// delays the arrival another case times.
describe.concurrent('the WS server delivers the copies released after one that expires before its dispatch', () => {
    it.for([
        { leadMs: 4, startsAfterMs: 0 },
        { leadMs: 6, startsAfterMs: 200 },
        { leadMs: 8, startsAfterMs: 400 },
        { leadMs: 10, startsAfterMs: 600 },
        { leadMs: 15, startsAfterMs: 800 },
        { leadMs: 20, startsAfterMs: 1_000 }
    ])('delivers them when chat-2 arrives $leadMs ms before chat-4 expires', { timeout: 30_000 }, async (
        { leadMs, startsAfterMs },
        { expect, onTestFinished }
    ) => {
        const link = await createLossyLink(
            {
                'chat-2': Number.POSITIVE_INFINITY,
                'chat-3': Number.POSITIVE_INFINITY,
                'chat-5': Number.POSITIVE_INFINITY
            },
            [],
            { onTestFinished }
        );
        const receipted = { ack: 'receiver' } as const;
        await link.run(startsAfterMs);
        await link.send(1, receipted);
        await link.runUntilConfirmed('chat-1');
        await link.send(2, receipted);
        await link.withStoppedClock(async () => {
            await link.send(3, { ...receipted, ttlMs: 300 });
            await link.send(4, { ...receipted, ttlMs: 3_000 });
        });
        await link.run(500);
        await link.withStoppedClock(async () => {
            await link.send(5, { ...receipted, ttlMs: 300 });
            await link.send(6, receipted);
        });
        await link.run(500);
        await link.runUntilConfirmed('chat-4');
        await link.runUntilConfirmed('chat-6');
        await link.send(7, receipted);
        await link.run(300);
        const arriveAtMs = link.expiresAtMs('chat-4') - leadMs;
        await link.run(arriveAtMs - Date.now() - 60);
        while (Date.now() < arriveAtMs) {
            // A busy wait: a timer may fire late by more than the lead.
        }
        await link.deliverLost('chat-2');
        await link.run(2_500);
        await link.send(8, receipted);

        expect(link.carrierPriorSeqs()).toMatchObject({ 'chat-4': 3, 'chat-6': 5, 'chat-7': 2 });
        await expect.poll(async () => (await link.receivedByPeer()).filter((msgId) => msgId !== 'chat-4'), {
            timeout: 8_000,
            interval: 50
        }).toEqual(['chat-1', 'chat-2', 'chat-6', 'chat-7', 'chat-8']);
    });
});

// Carried over from #1175. The origin's first two sends end before its third, so its next copy names no WS send while
// the server still holds chat-2 at the track's start. The server keeps admitting the track and, once the bounded hold
// ends, delivers the later copies in order. The server draws each track's renewal stretch at random; the shortest keeps
// the hold's end, 7 s after the gap, inside the run.
describe('the WS server holding a browser origin\'s track at its start, when the origin\'s next copy names no WS send', () => {
    beforeEach(() => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('keeps admitting the track and delivers the later copies in order once the bounded hold ends', async () => {
        const link = await createLossyLink({ 'chat-1': Number.POSITIVE_INFINITY }, []);
        await link.withStoppedClock(async () => {
            await link.send(1, { ttlMs: 2_000 });
            await link.send(2, { ttlMs: 2_000 });
        });
        await link.run(2_500);
        await link.send(3);
        await link.send(4);

        expect(link.carrierPriorSeqs()).toMatchObject({ 'chat-2': 1, 'chat-3': 0, 'chat-4': 3 });
        await expect.poll(link.receivedByPeer, { timeout: 12_000, interval: 100 }).toEqual(['chat-3', 'chat-4']);
    }, 20_000);

    // The server's receipt confirms 3, so the origin stops naming it; 4 is lost and ends.
    it('delivers the origin\'s next copy after the held copy it follows, a sequence between, once the hold ends', async () => {
        const lost = Number.POSITIVE_INFINITY;
        const link = await createLossyLink({ 'chat-1': lost, 'chat-2': lost, 'chat-4': lost }, []);
        await link.withStoppedClock(async () => {
            await link.send(1, { ttlMs: 2_000 });
            await link.send(2, { ttlMs: 2_000 });
            await link.send(3, { ack: 'receiver' });
            await link.send(4, { ttlMs: 2_000 });
        });
        await link.run(2_500);
        await link.runUntilConfirmed('chat-3');
        await link.send(5);

        expect(link.carrierPriorSeqs()).toMatchObject({ 'chat-3': 2, 'chat-5': 0 });
        await expect.poll(link.receivedByPeer, { timeout: 12_000, interval: 100 }).toEqual(['chat-3', 'chat-5']);
    }, 20_000);
});

// The server's own consumer of the room's chat throws while it is down. chat-2 ends while it is down; chat-3 names it,
// and chat-4 replaces chat-3 under one key before chat-3 is handed over, so the server completes chat-3 undelivered past
// chat-2, which its track passed with no stored copy. Its consumer then takes chat-4 and the copies after it.
describe('the WS server whose consumer fails while a copy ends', () => {
    it('completes a replaced copy past the ended one and hands its consumer the copies after it', async () => {
        const link = await createLossyLink({}, []);
        let down = false;
        const consumed: string[] = [];
        link.consumeAtServer(async (msg) => {
            if (down) {
                throw new Error('the consumer is down');
            }
            consumed.push(msg.id.msgId);
        });
        await link.send(1);
        await expect.poll(() => consumed, { timeout: 4_000, interval: 50 }).toEqual(['chat-1']);
        down = true;
        await link.send(2, { ttlMs: 1_000 });
        await link.run(1_500);
        await link.send(3, { supersedenceKey: 'K' });
        await link.send(4, { supersedenceKey: 'K' });
        down = false;
        await link.send(5);
        await link.send(6);

        await expect.poll(() => consumed, { timeout: 12_000, interval: 100 })
            .toEqual(['chat-1', 'chat-4', 'chat-5', 'chat-6']);
    }, 20_000);
});
