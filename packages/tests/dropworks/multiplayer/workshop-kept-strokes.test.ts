import { describe, expect, it } from 'vitest';

import type { DrawingInk } from '../../../../apps/dropworks/src/drawing/ink.ts';
import { WORKSHOP_PROTOCOL } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import type { WorkshopPacket } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { settleWorkshop } from './fake-workshop-room.ts';
import type { FakeWorkshopRoom } from './fake-workshop-room.ts';
import { openSeat, openWorkshop, readSavedDrawing } from './open-workshop-seats.ts';
import type { OpenedSeat } from './open-workshop-seats.ts';

/** Ink whose one point tells the drawings of a test apart. */
function toInk(mark: number): DrawingInk {
    return { style: 'paint', packed: [mark, 100] };
}

/** Draws one shape and lifts the pen, as a player does; the answer settles once the input is done with it. */
function draw(seat: OpenedSeat, mark: number): Promise<void> {
    const stroke = seat.connection.input.beginStroke();
    if (stroke === undefined) {
        throw new Error('Expected the pointer to be captured.');
    }
    return seat.connection.input.endStroke(toInk(mark), stroke.strokeId);
}

/** The marks of the saved drawing in the order it holds them, without the ink the room opened with. */
function readSavedMarks(room: FakeWorkshopRoom): number[] {
    return (readSavedDrawing(room)?.strokes ?? []).slice(1).map((stroke) => stroke.packed[0]);
}

/** Runs the seats' heartbeats side by side for a while. */
async function passTime(seats: readonly OpenedSeat[], ms: number): Promise<void> {
    for (let passed = 0; passed < ms; passed += 500) {
        for (const { seat } of seats) {
            await seat.timers.advance(500);
        }
        await settleWorkshop();
    }
}

function readActions(room: FakeWorkshopRoom, from: string): WorkshopPacket.Action[] {
    return room.sent.flatMap((sent) => sent.from === from && sent.packet.type === 'action' ? [sent.packet] : []);
}

const LOSE_HOST_ANSWERS: FakeWorkshopRoom['delivers'] = (sent, to) => !(sent.from === 'host' && to === 'guest');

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
        const appoint = {
            operation: 'appoint',
            targetPrincipalId: 'guest',
            targetSessionId: 'guest',
            expectedDirectorEpoch: 1
        } as const;
        await host.seat.dependencies.rallar.rooms.changeDirector(room.roomRef, appoint, 'appoint-guest');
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
        room.failsSaves = 'The server did not answer.';
        void draw(host, 7);
        await passTime([host], 6000);
        expect(readSavedMarks(room)).toEqual([]);
        room.failsSaves = undefined;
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
});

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
});
