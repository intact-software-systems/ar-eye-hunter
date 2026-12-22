import { afterEach, describe, expect, it, vi } from 'vitest';

import { decodeDrawingCheckpoint } from '../../../../apps/dropworks/src/drawing/drawing-checkpoint.ts';
import { settleWorkshop } from './fake-workshop-room.ts';
import { takeAnswerLimits } from './manual-answer-limits.ts';
import { openSeat, openWorkshop, readSavedDrawing } from './open-workshop-seats.ts';
import type { OpenedSeat } from './open-workshop-seats.ts';
import { draw, passTime } from './play-workshop-seats.ts';

const ROOM_SILENT = 'The room did not answer in time.';

afterEach(() => {
    vi.restoreAllMocks();
});

function readModes(seats: readonly OpenedSeat[]) {
    return seats.map(({ connection }) => connection.getState()?.mode);
}

describe('Dropworks saves the room commits after the host gave them up', () => {
    it('opens the board the host picked, and takes drawings on it', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        room.givesUpSave = (saved) => decodeDrawingCheckpoint(saved).right?.attempt === 2;
        await host.connection.act({ kind: 'board', board: 'drawbridge' });
        expect(host.connection.getState()?.epoch).toBe(1);
        room.givesUpSave = () => false;
        room.commitLateSave();
        void draw(guest, 7);
        await passTime([host, guest], 6000);
        for (const { connection } of [host, guest]) {
            expect(connection.isConnected()).toBe(true);
            expect(connection.getState()).toMatchObject({ epoch: 2, board: 'drawbridge', mode: 'drawing', strokes: [] });
        }
        void draw(guest, 8);
        void draw(host, 9);
        await passTime([host, guest], 6000);
        expect(readSavedDrawing(room)?.strokes.map((stroke) => stroke.packed[0]).sort()).toEqual([8, 9]);
        await host.connection.act({ kind: 'board', board: 'pottery' });
        expect(host.connection.getState()?.epoch).toBe(3);
    });

    it('takes in a player who joins on the late board, though nobody has touched the old one', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest'], ['late']);
        room.givesUpSave = (saved) => decodeDrawingCheckpoint(saved).right?.attempt === 2;
        await host.connection.act({ kind: 'board', board: 'drawbridge' });
        room.givesUpSave = () => false;
        room.commitLateSave();
        const late = await openSeat(room, 'late');
        await passTime([host, guest, late], 6000);
        for (const { connection } of [host, guest, late]) {
            expect(connection.getState()).toMatchObject({ epoch: 2, board: 'drawbridge', players: ['guest', 'host', 'late'] });
        }
    });

    it('runs the drop it froze, though a player took Ready back meanwhile', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        await guest.connection.act({ kind: 'ready' });
        room.givesUpSave = (saved) => decodeDrawingCheckpoint(saved).right?.frozen === true;
        await host.connection.act({ kind: 'ready' });
        await guest.connection.act({ kind: 'ready' });
        expect(readModes([host, guest])).toEqual(['drawing', 'drawing']);
        room.givesUpSave = () => false;
        room.commitLateSave();
        void draw(guest, 7);
        await passTime([host, guest], 6000);
        expect(readModes([host, guest])).toEqual(['running', 'running']);
        host.connection.advance({ props: {}, ink: [[1, 2, 0, true]] }, 'sheltered');
        await passTime([host, guest], 3000);
        expect(readModes([host, guest])).toEqual(['finished', 'finished']);
    });
});

describe('Dropworks reads the room never answers', () => {
    it.each(['session', 'director', 'checkpoint'] as const)('reconnects after an unanswered %s read', async (read) => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        const limits = takeAnswerLimits();
        guest.seat.closeSocket();
        room.unanswered = read;
        guest.seat.openSocket();
        await settleWorkshop();
        room.unanswered = undefined;
        await passTime([host, guest], 3000);
        expect(guest.connection.isConnected()).toBe(false);
        limits.expire();
        await passTime([host, guest], 3000);
        expect(guest.connection.isConnected()).toBe(true);
        expect(guest.events.problems).toEqual([ROOM_SILENT]);
    });

    it('tells the host of a player’s failed save as a problem that ends with the retry', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        const showProblem = vi.spyOn(host.events, 'showProblem');
        room.givesUpSave = () => true;
        void draw(guest, 7);
        await settleWorkshop();
        expect(showProblem).toHaveBeenCalledWith({ message: ROOM_SILENT, strokeId: undefined, isRetried: true });
        showProblem.mockClear();
        await host.connection.act({ kind: 'board', board: 'drawbridge' });
        expect(showProblem.mock.calls.map(([problem]) => problem.isRetried)).toEqual([false, false]);
    });

    it('ends the problem of a player’s failed save with its retry, though the host acted meanwhile', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        const showProblem = vi.spyOn(host.events, 'showProblem');
        const release = room.holdSaves();
        room.givesUpSave = () => true;
        void draw(guest, 7);
        await settleWorkshop();
        const ready = host.connection.act({ kind: 'ready' });
        release();
        await ready;
        expect(showProblem.mock.calls.map(([problem]) => problem.isRetried)).toEqual([true]);
    });
});
