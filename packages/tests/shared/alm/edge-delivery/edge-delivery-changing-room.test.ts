import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import { createRoomSend, EdgeRoom, interruptLane, type EdgeRoomInput } from './edge-delivery-room-fixture.ts';

/** `a` reaches `d` and `e` over the relay `b` alone. */
const TREE = { a: ['b', 'c'], b: ['a', 'd', 'e'], c: ['a'], d: ['b'], e: ['b'] };
/** `d` has a way over `c` too, and takes the one over `b`; `e` is behind `b` and `d`. */
const TWO_WAYS = { a: ['b', 'c'], b: ['a', 'd', 'e'], c: ['a', 'd'], d: ['b', 'c', 'e'], e: ['b', 'd'] };
const WITHOUT_B = { a: ['c'], c: ['a', 'd'], d: ['c', 'e'], e: ['d'] };
const WITHOUT_E = { a: ['b', 'c'], b: ['a', 'd'], c: ['a'], d: ['b'] };
const WITH_F = { ...TREE, c: ['a', 'f'], f: ['c'] };
/** `f` in the place of `d`. */
const F_FOR_D = { a: ['b', 'c'], b: ['a', 'e', 'f'], c: ['a'], e: ['b'], f: ['b'] };
/** No link of `TREE` is in either. */
const OVER_D = { a: ['d', 'e'], b: ['c', 'e'], c: ['b', 'd'], d: ['a', 'c'], e: ['a', 'b'] };
const OVER_C = { a: ['c'], b: ['c', 'd'], c: ['a', 'b', 'e'], d: ['b'], e: ['c'] };

const SESSION_IDS = ['a', 'b', 'c', 'd', 'e', 'f'];
const EVERY_LINK = Object.fromEntries(SESSION_IDS.map((sessionId) => [sessionId, SESSION_IDS.filter((peerId) => peerId !== sessionId)]));

describe.each([
    ['this way', undefined],
    ['today\'s way', []]
])('a room send over %s while its room changes', (_way, sendingSessionIds) => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(Date.parse('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    function createRoom(layout: EdgeRoomInput['layout']): EdgeRoom {
        const room = new EdgeRoom({ layout, links: EVERY_LINK, sendingSessionIds });
        room.linkDelayMs = 50;
        return room;
    }

    async function send(room: EdgeRoom, senderId: string, text: string): Promise<ALMessage> {
        const message = createRoomSend(senderId, text);
        await room.page(senderId).enqueue(message);
        return message;
    }

    it('gives a player who joins every later message and none that is open, and brings theirs to all', async () => {
        const room = createRoom(TREE);
        room.loses = ({ toPeerId }) => toPeerId === 'd';
        const before = await send(room, 'a', 'before');
        await room.run(25);

        await room.join('f');
        room.replan(WITH_F);
        const after = await send(room, 'a', 'after');
        await room.run(1_000);
        room.loses = () => false;
        const fromNewcomer = await send(room, 'f', 'hello');
        await room.run(6_000, 50);

        expect(room.readEnds('a', before)).toEqual(['acknowledged']);
        expect(await room.readApplicationsWith(before)).toEqual(['b', 'c', 'd', 'e']);
        expect(room.countArrivals(before, 'f')).toBe(0);
        expect(room.readEnds('a', after)).toEqual(['acknowledged']);
        expect(await room.readApplicationsWith(after)).toEqual(['b', 'c', 'd', 'e', 'f']);
        expect(room.readEnds('f', fromNewcomer)).toEqual(['acknowledged']);
        expect(await room.readApplicationsWith(fromNewcomer)).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it.each([
        ['before the copy comes', 10, ['b', 'c', 'd']],
        ['with the copy, whose confirmation is lost', 250, ['b', 'c', 'd', 'e']]
    ])('names a player who leaves %s, and sends them nothing more', async (_when, leavesAfterMs, reaches) => {
        const room = createRoom(TREE);
        room.loses = ({ fromPeerId }) => fromPeerId === 'e';
        const message = await send(room, 'a', 'hello');
        await room.run(leavesAfterMs, 10);

        await room.end('e');
        room.replan(WITHOUT_E);
        await room.run(100);
        const arrivals = room.countArrivals(message, 'e');
        await room.run(10_000, 100);

        expect(room.readEnds('a', message)).toEqual(['missing e']);
        expect(await room.readApplicationsWith(message)).toEqual(reaches);
        expect(room.countArrivals(message, 'e')).toBe(arrivals);
    });

    it('names a player whose page crashed, and has the confirmations of all others', async () => {
        const room = createRoom(TREE);
        room.crash('d');
        const message = await send(room, 'a', 'hello');
        await room.run(10_000, 100);

        expect(room.readEnds('a', message)).toEqual(['missing d']);
        expect(await room.readApplicationsWith(message)).toEqual(['b', 'c', 'e']);
    });

    it('gets around a relay that crashed while the layout still leads over it', async () => {
        const room = createRoom(TWO_WAYS);
        room.crash('b');
        const message = await send(room, 'a', 'hello');
        await room.run(5_000);

        const receipt = room.readReceipts('a', message).at(-1);
        expect(receipt).toMatchObject({ kind: 'acknowledgement', unconfirmedRecipientPeerIds: ['b'] });
        expect(await room.readApplicationsWith(message)).toEqual(['c', 'd', 'e']);
    });

    it('reaches those behind a relay that crashed once the next layout leads around it', async () => {
        const room = createRoom(TREE);
        room.crash('b');
        const message = await send(room, 'a', 'hello');
        await room.run(4_000);
        expect(await room.readApplicationsWith(message)).toEqual(['c']);

        room.replan(WITHOUT_B, ['a', 'c', 'd', 'e']);
        await room.run(6_000, 50);

        expect(room.readEnds('a', message)).toEqual(['missing b']);
        expect(await room.readApplicationsWith(message)).toEqual(['c', 'd', 'e']);
    });

    it('goes no further than it got when its sender crashed', async () => {
        const room = createRoom(TREE);
        room.loses = ({ toPeerId }) => toPeerId === 'e';
        const message = await send(room, 'a', 'hello');
        await room.run(25);
        room.crash('a');
        await room.run(500);
        room.loses = () => false;
        await room.run(10_000, 100);

        expect(room.readEnds('a', message)).toEqual([]);
        expect(await room.readApplicationsWith(message)).toEqual(['b', 'c', 'd']);
    });

    it('names the old session of a player who comes back with a new one, which gets only what is sent from then on', async () => {
        const room = createRoom(TREE);
        room.loses = ({ toPeerId }) => toPeerId === 'd';
        const before = await send(room, 'a', 'before');
        await room.run(200);
        room.crash('d');
        await room.join('f');
        room.replan(F_FOR_D, ['a', 'b', 'c', 'e', 'f']);
        const after = await send(room, 'a', 'after');
        await room.run(10_000, 100);

        expect(room.readEnds('a', before)).toEqual(['missing d']);
        expect(await room.readApplicationsWith(before)).toEqual(['b', 'c', 'e']);
        expect(room.readEnds('a', after)).toEqual(['acknowledged']);
        expect(await room.readApplicationsWith(after)).toEqual(['b', 'c', 'e', 'f']);
    });

    it.each([
        ['the copy', 'd', 0],
        // The new page knows nothing of what the last one handed its application.
        ['the confirmation', 'b', 1]
    ])('still reaches a player whose new page has the same session, when %s was lost', async (_what, loses, hadIt) => {
        const room = createRoom(TREE);
        room.loses = ({ fromPeerId, toPeerId }) => toPeerId === loses && (loses === 'd' || fromPeerId === 'd');
        const before = await send(room, 'a', 'before');
        await room.run(300);
        expect(room.deliveredIds('d')).toHaveLength(hadIt);

        await room.reload('d', { savesLast: false, awayMs: 500 });
        room.loses = () => false;
        const after = await send(room, 'a', 'after');
        await room.run(6_000, 50);

        for (const message of [before, after]) {
            expect(room.readEnds('a', message)).toEqual(['acknowledged']);
            expect(await room.readApplicationsWith(message)).toEqual(['b', 'c', 'd', 'e']);
        }
    });

    it.each([
        ['the copy', 'd', 0],
        ['the confirmation', 'b', 1]
    ])('still hears from a player whose link lost %s, closed and opens 3 s later', async (_what, loses, hadIt) => {
        const room = createRoom(TREE);
        room.loses = ({ fromPeerId, toPeerId }) => toPeerId === loses && (loses === 'd' || fromPeerId === 'd');
        const message = await send(room, 'a', 'hello');
        await room.run(300);
        expect(room.deliveredIds('d')).toHaveLength(hadIt);
        const reopens = [interruptLane(room, 'b', 'd'), interruptLane(room, 'd', 'b')];
        room.loses = () => false;
        await room.run(3_000);
        expect(room.readEnds('a', message)).toEqual([]);

        reopens.forEach((reopen) => reopen());
        await room.run(3_000);

        expect(room.readEnds('a', message)).toEqual(['acknowledged']);
        expect(await room.readApplicationsWith(message)).toEqual(['b', 'c', 'd', 'e']);
    });

    describe('when the layout changes', () => {
        it.each([
            ['while the copies are on their way', 75, [OVER_D]],
            ['while the confirmations are on their way', 130, [OVER_D]],
            ['twice in 60 ms while the copies are on their way', 75, [OVER_D, OVER_C]],
            ['twice in 60 ms while the confirmations are on their way', 130, [OVER_D, OVER_C]]
        ])('reaches everybody once without a resend to all, %s', async (_when, changesAfterMs, layouts) => {
            const room = createRoom(TREE);
            const messages = [await send(room, 'a', 'before')];
            await room.run(changesAfterMs, 5);
            for (const layout of layouts) {
                room.replan(layout);
                messages.push(await send(room, 'a', 'after'));
                await room.run(60, 5);
            }
            await room.run(6_000, 50);

            for (const message of messages) {
                expect(room.readEnds('a', message)).toEqual(['acknowledged']);
                expect(await room.readApplicationsWith(message)).toEqual(['b', 'c', 'd', 'e']);
                expect(['b', 'c', 'd', 'e'].filter((peerId) => room.countArrivals(message, peerId) > 2)).toEqual([]);
            }
        });

        it('reaches everybody once while only some pages know the new one', async () => {
            const room = createRoom(TREE);
            room.replan(OVER_D, ['a', 'e']);
            const first = await send(room, 'a', 'first');
            await room.run(60, 5);
            room.tellLayout(['d']);
            const second = await send(room, 'a', 'second');
            await room.run(1_000);
            room.tellLayout(['b', 'c']);
            await room.run(6_000, 50);

            for (const message of [first, second]) {
                expect(room.readEnds('a', message)).toEqual(['acknowledged']);
                expect(await room.readApplicationsWith(message)).toEqual(['b', 'c', 'd', 'e']);
            }
        });
    });
});
