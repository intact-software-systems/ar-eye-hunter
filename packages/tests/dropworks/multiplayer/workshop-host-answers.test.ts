import { describe, expect, it } from 'vitest';

import { WORKSHOP_PROTOCOL } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import type { WorkshopPacket } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { settleWorkshop } from './fake-workshop-room.ts';
import { openWorkshop, readSavedDrawing } from './open-workshop-seats.ts';
import { draw, LOSE_HOST_ANSWERS, passTime } from './play-workshop-seats.ts';

describe('Dropworks host that answers guests while it saves (D1163)', () => {
    it('keeps its guests connected through a long save, and tells them nothing the save has not stored', async () => {
        const { room, host, guests: [guest, other] } = await openWorkshop(['guest', 'other']);
        const saved = readSavedDrawing(room)?.sequence ?? 0;
        const sentBefore = room.sent.length;
        const release = room.holdSaves();
        void draw(host, 5);
        await passTime([host, guest, other], 20_000);
        expect([guest.events.waits, other.events.waits]).toEqual([1, 1]);
        const answers = room.sent.slice(sentBefore).filter((sent) => sent.from === 'host').map((sent) => sent.packet);
        expect(answers.length).toBeGreaterThan(0);
        for (const answer of answers) {
            expect(answer.type).toBe('pulse');
            expect(answer.type === 'pulse' && answer.sequence).toBe(saved);
        }
        expect(guest.connection.getState()?.strokes).toHaveLength(1);
        release();
        await passTime([host, guest, other], 3000);
        expect(guest.connection.getState()?.strokes).toHaveLength(2);
    });

    it('sends a guest that missed the last round it published that round again, not the one it is saving', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = LOSE_HOST_ANSWERS;
        await draw(host, 5);
        const published = readSavedDrawing(room)?.sequence ?? 0;
        room.delivers = () => true;
        const release = room.holdSaves();
        void draw(host, 6);
        await passTime([host, guest], 3000);
        expect(guest.connection.getState()?.strokes).toHaveLength(2);
        expect(guest.connection.isConnected()).toBe(true);
        const answers = room.sent.filter((sent) => sent.from === 'host').slice(-2).map((sent) => sent.packet);
        expect(answers.map((answer) => 'sequence' in answer && answer.sequence)).toEqual([published, published]);
        release();
        await passTime([host, guest], 3000);
        expect(guest.connection.getState()?.strokes).toHaveLength(3);
    });

    it('does not show the vote that starts the drop until the frozen drawing is saved', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = LOSE_HOST_ANSWERS;
        void guest.connection.act({ kind: 'ready' });
        await settleWorkshop();
        expect(host.connection.getState()?.ready).toEqual(['guest']);
        room.delivers = () => true;
        const release = room.holdSaves();
        void host.connection.act({ kind: 'ready' });
        await passTime([host, guest], 3000);
        expect(guest.connection.getState()?.ready).toEqual(['guest']);
        expect(guest.connection.getState()?.mode).toBe('drawing');
        release();
        await passTime([host, guest], 3000);
        expect(guest.connection.getState()?.mode).toBe('running');
    });

    it.each([
        ['a join it has not admitted', (hello: WorkshopPacket.Hello) => ({ ...hello, join: hello.join + 1 })],
        ['another attempt', (hello: WorkshopPacket.Hello) => ({ ...hello, epoch: hello.epoch + 1 })],
        ['a later drawing', (hello: WorkshopPacket.Hello) => ({ ...hello, sequence: hello.sequence + 1 })]
    ])('lets a hello of %s wait for the save', async (_case, change) => {
        const { room, host } = await openWorkshop(['guest']);
        const hello = room.sent.flatMap(({ from, packet }) => from === 'guest' && packet.type === 'hello' ? [packet] : [])
            .at(-1);
        if (hello === undefined) {
            throw new Error('Expected the guest to have said hello.');
        }
        const release = room.holdSaves();
        void draw(host, 5);
        await settleWorkshop();
        const sentBefore = room.sent.length;
        room.deliverRaw('guest', 'host', { ...change(hello), protocol: WORKSHOP_PROTOCOL });
        await settleWorkshop();
        expect(room.sent.slice(sentBefore)).toEqual([]);
        release();
        await settleWorkshop();
        expect(room.sent.slice(sentBefore).some((sent) => sent.from === 'host')).toBe(true);
    });
});
