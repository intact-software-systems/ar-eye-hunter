import { describe, expect, it } from 'vitest';

import { WORKSHOP_PROTOCOL } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { settleWorkshop } from './fake-workshop-room.ts';
import type { FakeWorkshopRoom } from './fake-workshop-room.ts';
import { openSeat, openWorkshop, readSavedDrawing } from './open-workshop-seats.ts';
import { appoint, draw, LOSE_HOST_ANSWERS, passTime, readActions, readSavedMarks, toInk } from './play-workshop-seats.ts';

describe('Dropworks finished drawings a guest keeps (D1163)', () => {
    it('saves a drawing finished while its reservation waited behind a save longer than the silence limit', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        const release = room.holdSaves();
        void draw(guest, 7);
        await passTime([host, guest], 8000);
        release();
        await passTime([host, guest], 9000);
        expect(readSavedMarks(room)).toEqual([7]);
    });

    it('saves a drawing finished before its reservation was granted when the host then fell silent', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = LOSE_HOST_ANSWERS;
        void draw(guest, 7);
        await passTime([host, guest], 8000);
        expect(guest.events.waits).toBeGreaterThan(0);
        room.delivers = () => true;
        await passTime([host, guest], 9000);
        expect(readSavedMarks(room)).toEqual([7]);
        expect(guest.connection.getState()?.strokes).toHaveLength(2);
    });

    it('keeps up to sixteen finished drawings through a disconnect, sends none meanwhile, and then saves each once in order', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        // The room's own first shape makes way, so the sixteen fill the board.
        await host.connection.act({ kind: 'undo' });
        await settleWorkshop();
        room.delivers = (sent) => sent.from !== 'guest';
        const marks = Array.from({ length: 16 }, (_, index) => index + 1);
        const finishes = marks.map((mark) => draw(guest, mark));
        expect(guest.connection.input.beginStroke()).toBeUndefined();
        expect(guest.events.problems.at(-1)).toMatch(/16 shapes.*awaiting confirmation/);
        await settleWorkshop();
        guest.seat.closeSocket();
        await Promise.all(finishes);
        await settleWorkshop();
        const beforeReconnect = readActions(room, 'guest');
        expect(beforeReconnect.map((action) => action.command.kind)).toEqual(['reserve']);
        room.delivers = () => true;
        guest.seat.openSocket();
        await passTime([host, guest], 6000);
        expect(readSavedDrawing(room)?.strokes.map((stroke) => stroke.packed[0])).toEqual(marks);
        // What was queued under the earlier join never enters the later connection: every command names the new one.
        const join = beforeReconnect[0].command.join;
        const afterReconnect = readActions(room, 'guest').slice(beforeReconnect.length);
        expect(afterReconnect.every((action) => action.command.join > join)).toBe(true);
    });

    it('sends neither a drawing whose pen was still down at the disconnect nor one its player cancelled', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = (sent) => sent.from !== 'guest';
        const input = guest.connection.input;
        const cancelled = input.beginStroke()?.strokeId ?? '';
        void input.endStroke(null, cancelled);
        const open = input.beginStroke()?.strokeId ?? '';
        guest.seat.closeSocket();
        await input.endStroke(toInk(9), open);
        room.delivers = () => true;
        guest.seat.openSocket();
        await passTime([host, guest], 6000);
        expect(readSavedMarks(room)).toEqual([]);
        expect(readSavedDrawing(room)?.reservations).toEqual([]);
    });

    it('shows a drawing once when the host saved it but its answer was lost', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        const stroke = guest.connection.input.beginStroke();
        expect(await stroke?.granted).toBe(true);
        room.delivers = LOSE_HOST_ANSWERS;
        void guest.connection.input.endStroke(toInk(7), stroke?.strokeId ?? '');
        await settleWorkshop();
        expect(readSavedMarks(room)).toEqual([7]);
        await passTime([host, guest], 8000);
        room.delivers = () => true;
        await passTime([host, guest], 9000);
        expect(readSavedMarks(room)).toEqual([7]);
        await guest.connection.act({ kind: 'undo' });
        await passTime([host, guest], 6000);
        expect(readSavedMarks(room)).toEqual([]);
        expect(guest.events.problems).toEqual([]);
    });

    it('saves a guest’s waiting drawings in order after it reloads', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = (sent) => sent.from !== 'guest';
        for (const mark of [1, 2, 3]) {
            void draw(guest, mark);
        }
        await settleWorkshop();
        guest.close();
        room.delivers = () => true;
        const reloaded = await openSeat(room, 'guest');
        await passTime([host, reloaded], 6000);
        expect(readSavedMarks(room)).toEqual([1, 2, 3]);
        reloaded.close();
        const again = await openSeat(room, 'guest');
        await passTime([host, again], 6000);
        expect(readSavedMarks(room)).toEqual([1, 2, 3]);
    });

    it('saves waiting drawings through the next host, those of the guest that becomes it included', async () => {
        const { room, host, guests: [guest, other] } = await openWorkshop(['guest', 'other']);
        room.delivers = () => false;
        for (const mark of [1, 2]) {
            void draw(guest, mark);
            void draw(other, mark + 10);
        }
        await settleWorkshop();
        host.close();
        room.delivers = () => true;
        await appoint(room, host, 'guest');
        await passTime([guest, other], 12_000);
        expect(guest.connection.isHost()).toBe(true);
        const saved = readSavedMarks(room);
        expect(saved.filter((mark) => mark < 10)).toEqual([1, 2]);
        expect(saved.filter((mark) => mark > 10)).toEqual([11, 12]);
    });

    it('tells the player which waiting drawing a full board refused, and does not send it again', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = LOSE_HOST_ANSWERS;
        void draw(guest, 1);
        void draw(guest, 2);
        guest.seat.closeSocket();
        for (let mark = 101; mark <= 114; mark++) {
            await draw(host, mark);
        }
        room.delivers = () => true;
        guest.seat.openSocket();
        await passTime([host, guest], 6000);
        expect(readSavedDrawing(room)?.strokes).toHaveLength(16);
        expect(readSavedMarks(room).at(-1)).toBe(1);
        expect(guest.events.problems).toEqual(['Board full or reservation unavailable']);
        await host.connection.act({ kind: 'undo' });
        await passTime([host, guest], 6000);
        expect(readSavedMarks(room)).not.toContain(2);
    });

    it('counts the drawings still waiting after a reload towards the sixteen a player may have waiting', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = (sent) => sent.from !== 'guest';
        for (let mark = 1; mark <= 16; mark++) {
            void draw(guest, mark);
        }
        await settleWorkshop();
        guest.close();
        room.delivers = (sent) => sent.packet.type !== 'action';
        const reloaded = await openSeat(room, 'guest');
        expect(reloaded.connection.getState()?.mode).toBe('drawing');
        expect(reloaded.connection.input.beginStroke()).toBeUndefined();
        expect(reloaded.events.problems.at(-1)).toMatch(/16 shapes.*awaiting confirmation/);
    });

    it('sends a drawing again whose place the host released before the drawing arrived', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        const stroke = guest.connection.input.beginStroke();
        expect(await stroke?.granted).toBe(true);
        const strokeId = stroke?.strokeId ?? '';
        const [reserve] = readActions(room, 'guest');
        room.delivers = (sent) => sent.packet.type !== 'action';
        void guest.connection.input.endStroke(toInk(7), strokeId);
        const command = { ...reserve.command, kind: 'release', strokeId, seq: reserve.command.seq + 1 } as const;
        room.deliverRaw('guest', 'host', { ...reserve, command, protocol: WORKSHOP_PROTOCOL });
        await settleWorkshop();
        expect(readSavedDrawing(room)?.reservations).toEqual([]);
        expect(readSavedMarks(room)).toEqual([]);
        room.delivers = () => true;
        await passTime([host, guest], 6000);
        expect(readSavedMarks(room)).toEqual([7]);
    });

    it('saves the host’s own drawing once its saves succeed again', async () => {
        const { room, host } = await openWorkshop([]);
        room.losesSave = () => true;
        void draw(host, 7);
        await passTime([host], 6000);
        expect(readSavedMarks(room)).toEqual([]);
        room.losesSave = () => false;
        await passTime([host], 6000);
        expect(readSavedMarks(room)).toEqual([7]);
    });

    it('still saves a drawing the device could not keep, and tells the player', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        room.failsDeviceWrites = 'This device has no space left.';
        await draw(guest, 7);
        await passTime([host, guest], 2000);
        expect(readSavedMarks(room)).toEqual([7]);
        expect(guest.events.problems).toEqual(['This device has no space left.']);
    });

    it.each([
        ['never reached the host', (sent: FakeWorkshopRoom.Sent) => sent.from !== 'guest'],
        ['was saved but its answer was lost', LOSE_HOST_ANSWERS]
    ])('undoes one drawing once when the Undo %s', async (_case, delivers) => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        await draw(guest, 1);
        await draw(guest, 2);
        room.delivers = delivers;
        void guest.connection.act({ kind: 'undo' });
        await passTime([host, guest], 8000);
        room.delivers = () => true;
        await passTime([host, guest], 9000);
        expect(readSavedMarks(room)).toEqual([1]);
    });

    it('tells once of a drawing the board had no place for, and does not send it when a place is free again', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = (sent) => sent.packet.type !== 'action';
        void draw(guest, 1);
        for (let mark = 101; mark <= 115; mark++) {
            await draw(host, mark);
        }
        room.delivers = () => true;
        await passTime([host, guest], 6000);
        expect(guest.events.problems).toEqual(['Board full or reservation unavailable']);
        await host.connection.act({ kind: 'undo' });
        await passTime([host, guest], 6000);
        expect(readSavedMarks(room)).not.toContain(1);
        expect(guest.events.problems).toHaveLength(1);
    });

    it('saves the host’s drawing once when its connection drops during the save', async () => {
        const { room, host } = await openWorkshop([]);
        const release = room.holdSaves();
        void draw(host, 7);
        await settleWorkshop();
        host.seat.closeSocket();
        host.seat.openSocket();
        await settleWorkshop();
        release();
        await passTime([host], 6000);
        expect(readSavedMarks(room)).toEqual([7]);
        expect(readSavedDrawing(room)?.reservations).toEqual([]);
    });
});
