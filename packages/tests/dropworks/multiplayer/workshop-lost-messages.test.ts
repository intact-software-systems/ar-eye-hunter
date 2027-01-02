import { describe, expect, it } from 'vitest';

import { WORKSHOP_PROTOCOL } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import type { WorkshopPacket } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { settleWorkshop } from './fake-workshop-room.ts';
import type { FakeWorkshopRoom } from './fake-workshop-room.ts';
import { openSeat, openWorkshop } from './open-workshop-seats.ts';
import { draw, passTime, readSavedMarks } from './play-workshop-seats.ts';

/** Control messages are sent once, without a receipt: the game's own heartbeat repairs a lost one (D1168). */
const HEARTBEAT_MS = 1500;

/** The room loses the next packet of one type and delivers everything else; answers whether it has lost it. */
function loseNext(room: FakeWorkshopRoom, type: WorkshopPacket.Control['type']): () => boolean {
    let lost = false;
    room.delivers = (sent) => {
        if (lost || sent.packet.type !== type) {
            return true;
        }
        lost = true;
        return false;
    };
    return () => lost;
}

describe('Dropworks control messages lost once (D1168)', () => {
    it('joins a guest whose first hello is lost at the next heartbeat', async () => {
        const { room, host } = await openWorkshop([], ['guest']);
        const isLost = loseNext(room, 'hello');
        const guest = await openSeat(room, 'guest');
        expect(isLost()).toBe(true);
        expect(guest.connection.getState()).toBeUndefined();
        await passTime([host, guest], HEARTBEAT_MS);
        expect(guest.connection.getState()?.players).toEqual(['guest', 'host']);
    });

    it('sends a guest’s hellos and commands to its host alone, the only seat that answers them', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest', 'other']);
        void guest.connection.act({ kind: 'ready' });
        await settleWorkshop();
        const sent = room.sent.filter(({ from }) => from === 'guest');
        expect(new Set(sent.map(({ packet }) => packet.type))).toEqual(new Set(['hello', 'action']));
        expect(new Set(sent.map(({ recipients }) => recipients.join()))).toEqual(new Set(['host']));
    });

    it.each(['action', 'state'] as const)('saves a drawing whose %s is lost at the next heartbeat', async (type) => {
        const { room, host, guests: [guest, other] } = await openWorkshop(['guest', 'other']);
        const isLost = loseNext(room, type);
        void draw(guest, 7);
        await passTime([host, guest, other], HEARTBEAT_MS);
        expect(isLost()).toBe(true);
        expect(readSavedMarks(room)).toEqual([7]);
        for (const seat of [host, guest, other]) {
            expect(seat.connection.getState()?.strokes).toHaveLength(2);
        }
        expect(guest.events.problems).toEqual([]);
    });

    it('counts a ready vote whose message is lost at the next heartbeat', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        const isLost = loseNext(room, 'action');
        void guest.connection.act({ kind: 'ready' });
        await passTime([host, guest], HEARTBEAT_MS);
        expect(isLost()).toBe(true);
        expect(host.connection.getState()?.ready).toEqual(['guest']);
    });

    it('keeps a guest connected when a pulse is lost', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        const isLost = loseNext(room, 'pulse');
        await passTime([host, guest], 9000);
        expect(isLost()).toBe(true);
        expect(guest.events.waits).toBe(1);
    });

    it('tells a guest of another version to reload at its next hello when the first notice is lost', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        const isLost = loseNext(room, 'incompatible');
        const otherVersion = { type: 'hello', protocol: WORKSHOP_PROTOCOL + 1 };
        room.deliverRaw('guest', 'host', otherVersion);
        await settleWorkshop();
        expect(isLost()).toBe(true);
        expect(guest.events.incompatibles).toBe(0);
        room.deliverRaw('guest', 'host', otherVersion);
        await settleWorkshop();
        expect(guest.events.incompatibles).toBe(1);
    });

    // A packet can come straight from the other browser or through the server, so an earlier one can arrive last.
    it('changes nothing when every packet arrives once more, the latest first', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        await draw(guest, 7);
        await guest.connection.act({ kind: 'ready' });
        await settleWorkshop();
        const readRounds = () => [host, guest].map(({ connection }) => connection.getState());
        const before = structuredClone(readRounds());
        for (const { from, packet, recipients } of [...room.sent].reverse()) {
            for (const to of recipients) {
                room.deliverRaw(from, to, { ...packet, protocol: WORKSHOP_PROTOCOL });
            }
        }
        await settleWorkshop();
        expect(readRounds()).toEqual(before);
        expect(before[0]?.ready).toEqual(['guest']);
        expect(readSavedMarks(room)).toEqual([7]);
    });
});

describe('Dropworks control messages that go straight between the browsers and through the server at once', () => {
    /** What the players saw and what the server carried while a guest drew, voted and waited. */
    async function playTogether(links: FakeWorkshopRoom.Links) {
        const { room, host, guests: [guest] } = await openWorkshop(['guest'], [], links);
        const waits = guest.events.waits;
        void draw(guest, 5);
        await settleWorkshop();
        void guest.connection.act({ kind: 'ready' });
        await settleWorkshop();
        const savedAtOnce = readSavedMarks(room);
        const readyAtOnce = host.connection.getState()?.ready;
        await passTime([host, guest], 20_000);
        return {
            savedAtOnce,
            readyAtOnce,
            newWaits: guest.events.waits - waits,
            problems: guest.events.problems,
            shared: guest.connection.getState()?.strokes.length,
            carried: room.sent.map(({ from, packet }) => `${from} ${packet.type}`).sort()
        };
    }

    it.each(['dead', 'open'] as const)('keep a guest in play as the server alone does, for no more messages, over %s links', async (links) => {
        const throughServer = await playTogether('none');
        expect(throughServer).toMatchObject({ savedAtOnce: [5], readyAtOnce: ['guest'], newWaits: 0, shared: 2 });
        expect(await playTogether(links)).toEqual(throughServer);
    });
});
