import { describe, expect, it, vi } from 'vitest';

import { withDifficulty } from '../../../../apps/dropworks/src/challenges/one-line.ts';
import { decodeDrawingCheckpoint } from '../../../../apps/dropworks/src/drawing/drawing-checkpoint.ts';
import { WORKSHOP_PROTOCOL } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { settleWorkshop } from './fake-workshop-room.ts';
import { openSeat, openWorkshop, readSavedDrawing } from './open-workshop-seats.ts';
import {
    appoint,
    draw,
    passTime,
    passUntilFree,
    readActions,
    readSavedMarks,
    toInk
} from './play-workshop-seats.ts';

describe('Dropworks finished drawings nothing overtakes or strands (D1163)', () => {
    it('keeps a drawing whose save the room refused to a host it had already replaced', async () => {
        const { room, host, guests: [guest, other] } = await openWorkshop(['guest', 'other']);
        const stroke = guest.connection.input.beginStroke();
        expect(await stroke?.granted).toBe(true);
        const announce = room.holdDirectorNews();
        await appoint(room, host, 'other');
        void guest.connection.input.endStroke(toInk(7), stroke?.strokeId ?? '');
        await settleWorkshop();
        expect(readSavedMarks(room)).toEqual([]);
        announce();
        await passTime([host, guest, other], 9000);
        expect(other.connection.isHost()).toBe(true);
        expect(readSavedMarks(room)).toEqual([7]);
    });

    it('keeps a drawing whose place the room refused to a host it had already replaced', async () => {
        const { room, host, guests: [guest, other] } = await openWorkshop(['guest', 'other']);
        const announce = room.holdDirectorNews();
        await appoint(room, host, 'other');
        void draw(guest, 7);
        await settleWorkshop();
        expect(readSavedDrawing(room)?.reservations).toEqual([]);
        announce();
        await passTime([host, guest, other], 9000);
        expect(readSavedMarks(room)).toEqual([7]);
        expect(guest.events.problems).not.toContain('Board full or reservation unavailable');
    });

    it('keeps the host’s own drawing while the room’s roster misses the host', async () => {
        const { room, host } = await openWorkshop([]);
        const stroke = host.connection.input.beginStroke();
        expect(await stroke?.granted).toBe(true);
        room.absent.add('host');
        void host.connection.input.endStroke(toInk(7), stroke?.strokeId ?? '');
        await settleWorkshop();
        room.absent.clear();
        await passTime([host], 6000);
        expect(readSavedMarks(room)).toEqual([7]);
    });

    it('does not start the drop without a drawing the host still has to save', async () => {
        const { room, host } = await openWorkshop([]);
        const stroke = host.connection.input.beginStroke();
        expect(await stroke?.granted).toBe(true);
        room.losesSave = (saved) => (decodeDrawingCheckpoint(saved).right?.strokes.length ?? 0) > 1;
        await host.connection.input.endStroke(toInk(7), stroke?.strokeId ?? '');
        await host.connection.act({ kind: 'ready' });
        expect(host.connection.getState()?.mode).toBe('drawing');
        expect(host.connection.getState()?.ready).toEqual([]);
        room.losesSave = () => false;
        await host.connection.act({ kind: 'ready' });
        await settleWorkshop();
        expect(host.connection.getState()?.mode).toBe('running');
        expect(readSavedMarks(room)).toEqual([7]);
    });

    it('sends a guest’s interrupted drawing before its Ready, and tells the player once', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        const stroke = guest.connection.input.beginStroke();
        expect(await stroke?.granted).toBe(true);
        room.delivers = (sent) => sent.packet.type !== 'action';
        void guest.connection.input.endStroke(toInk(7), stroke?.strokeId ?? '');
        const [reserve] = readActions(room, 'guest');
        const command = {
            ...reserve.command,
            kind: 'release',
            strokeId: stroke?.strokeId ?? '',
            seq: reserve.command.seq + 1
        } as const;
        room.deliverRaw('guest', 'host', { ...reserve, command, protocol: WORKSHOP_PROTOCOL });
        // The state that shows the release arrives, and nothing after it that would have the guest send again.
        let answers = 0;
        room.delivers = (sent) => sent.from === 'host' && answers++ === 0;
        await passUntilFree([host, guest], guest.connection.input);
        room.delivers = () => true;
        void guest.connection.act({ kind: 'ready' });
        await passTime([host, guest], 15_000);
        expect(readSavedMarks(room)).toEqual([7]);
        expect(guest.connection.getState()?.ready).toEqual(['guest']);
        expect(guest.events.problems.length).toBeLessThanOrEqual(1);
    });

    it('keeps a one-line drawing while the pen passes to another player during the host’s return', async () => {
        const { room, host, guests: [guest, other] } = await openWorkshop(['guest', 'other']);
        await host.connection.act({ kind: 'board', board: withDifficulty('observatory', true) });
        await passTime([host, guest, other], 2000);
        await host.connection.act({ kind: 'board', board: withDifficulty('pancake', true) });
        await passTime([host, guest, other], 2000);
        expect(other.connection.getState()?.epoch).toBe(3);
        room.delivers = () => false;
        void draw(other, 7);
        await settleWorkshop();
        const asked = readActions(room, 'other').filter((action) => action.command.kind === 'reserve').length;
        for (const { seat } of [host, guest, other]) {
            seat.closeSocket();
        }
        room.delivers = (sent, to) => sent.from !== 'guest' && to !== 'guest';
        for (const { seat } of [host, guest, other]) {
            seat.openSocket();
        }
        await passTime([host, guest, other], 6000);
        expect(host.connection.getState()?.players).toEqual(['host', 'other']);
        expect(readActions(room, 'other').filter((action) => action.command.kind === 'reserve')).toHaveLength(asked);
        room.delivers = () => true;
        await passTime([host, guest, other], 9000);
        expect(readSavedDrawing(room)?.strokes.map((stroke) => stroke.packed[0])).toEqual([7]);
    });

    it('frees a place whose release was lost, so the next drawing is saved', async () => {
        const { room, host } = await openWorkshop([]);
        const cancelled = host.connection.input.beginStroke();
        expect(await cancelled?.granted).toBe(true);
        room.losesSave = () => true;
        await host.connection.input.endStroke(null, cancelled?.strokeId ?? '');
        expect(readSavedDrawing(room)?.reservations).toHaveLength(1);
        room.losesSave = () => false;
        void draw(host, 7);
        await passTime([host], 6000);
        expect(readSavedMarks(room)).toEqual([7]);
        expect(readSavedDrawing(room)?.reservations).toEqual([]);
    });

    it('saves two drawings in order when only the save of the first was lost', async () => {
        const { room, host } = await openWorkshop([]);
        const first = host.connection.input.beginStroke();
        expect(await first?.granted).toBe(true);
        let lost = 0;
        // The save of the first drawing, not the release of its place that follows.
        room.losesSave = () => lost++ === 0;
        void host.connection.input.endStroke(toInk(1), first?.strokeId ?? '');
        void draw(host, 2);
        await passTime([host], 6000);
        expect(lost).toBeGreaterThan(1);
        expect(readSavedMarks(room)).toEqual([1, 2]);
    });

    it('undoes the drawing whose save was lost, not the one before it', async () => {
        const { room, host } = await openWorkshop([]);
        await draw(host, 1);
        const second = host.connection.input.beginStroke();
        expect(await second?.granted).toBe(true);
        room.losesSave = () => true;
        await host.connection.input.endStroke(toInk(2), second?.strokeId ?? '');
        await host.connection.act({ kind: 'undo' });
        expect(readSavedMarks(room)).toEqual([1]);
        room.losesSave = () => false;
        await host.connection.act({ kind: 'undo' });
        await passTime([host], 6000);
        expect(readSavedMarks(room)).toEqual([1]);
    });

    it('starts the drop after a cancelled stroke whose release was lost', async () => {
        const { room, host } = await openWorkshop([]);
        const cancelled = host.connection.input.beginStroke();
        expect(await cancelled?.granted).toBe(true);
        room.losesSave = () => true;
        await host.connection.input.endStroke(null, cancelled?.strokeId ?? '');
        expect(readSavedDrawing(room)?.reservations).toHaveLength(1);
        room.losesSave = () => false;
        await host.connection.act({ kind: 'ready' });
        await passTime([host], 2000);
        expect(host.connection.getState()?.mode).toBe('running');
    });

    it('sends no later drawing while an earlier one is not judged', async () => {
        const { room, host } = await openWorkshop([]);
        const first = host.connection.input.beginStroke();
        expect(await first?.granted).toBe(true);
        room.losesSave = () => true;
        void host.connection.input.endStroke(toInk(1), first?.strokeId ?? '');
        await draw(host, 2);
        room.losesSave = () => false;
        // The room's roster misses the host just when its first drawing is judged.
        vi.spyOn(room.absent, 'has').mockReturnValueOnce(true);
        await host.connection.act({ kind: 'ready' });
        expect(readSavedMarks(room)).toEqual([]);
        await passTime([host], 6000);
        expect(readSavedMarks(room)).toEqual([1, 2]);
    });

    it('saves drawings of several pointers in the order they were begun', async () => {
        const { room, host } = await openWorkshop([]);
        const release = room.holdSaves();
        const input = host.connection.input;
        const [first, second, third] = [1, 2, 3].map(() => input.beginStroke()?.strokeId ?? '');
        void input.endStroke(toInk(3), third);
        void input.endStroke(toInk(1), first);
        release();
        await settleWorkshop();
        void input.endStroke(toInk(2), second);
        await settleWorkshop();
        expect(readSavedMarks(room)).toEqual([1, 2, 3]);
    });

    it('never puts a drawing kept for one challenge on the board of the next', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = (sent) => sent.from !== 'guest';
        void draw(guest, 7);
        await settleWorkshop();
        await host.connection.act({ kind: 'board', board: 'drawbridge' });
        room.delivers = () => true;
        await passTime([host, guest], 6000);
        expect(guest.events.rounds.at(-1)?.state.board).toBe('drawbridge');
        const next = guest.events.rounds.filter(({ state }) => state.board === 'drawbridge');
        expect(next.flatMap((round) => round.kept)).toEqual([]);
        expect(readSavedDrawing(room)?.strokes).toEqual([]);
    });
});

describe('Dropworks drawings a round shows as waiting (D1163)', () => {
    it('shows a drawing as waiting from a lost save until it is saved, and tells the lost save once', async () => {
        const { room, host } = await openWorkshop([]);
        const stroke = host.connection.input.beginStroke();
        expect(await stroke?.granted).toBe(true);
        room.losesSave = () => true;
        await host.connection.input.endStroke(toInk(7), stroke?.strokeId ?? '');
        expect(host.events.rounds.at(-1)?.kept.map((kept) => kept.strokeId)).toEqual([stroke?.strokeId]);
        const told = host.events.problems.length;
        let lost = 0;
        room.losesSave = () => ++lost > 0;
        await passTime([host], 1500);
        expect(lost).toBe(1);
        expect(host.events.problems).toHaveLength(told + 1);
        room.losesSave = () => false;
        await passTime([host], 3000);
        expect(host.events.rounds.at(-1)?.kept).toEqual([]);
        expect(readSavedMarks(room)).toEqual([7]);
    });

    it('shows a waiting drawing again after a reload', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = (sent) => sent.from !== 'guest';
        void draw(guest, 7);
        await settleWorkshop();
        guest.close();
        room.delivers = (sent) => sent.packet.type !== 'action';
        const reloaded = await openSeat(room, 'guest');
        expect(reloaded.events.rounds.at(-1)?.kept.map((kept) => kept.kind === 'finish' && kept.packed[0])).toEqual([7]);
    });

    it('stops waiting with a drawing the drop left behind', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = (sent) => sent.from !== 'guest';
        void draw(guest, 7);
        guest.seat.closeSocket();
        room.absent.add('guest');
        await passTime([host], 2000);
        await host.connection.act({ kind: 'ready' });
        await passTime([host], 1000);
        expect(host.connection.getState()?.mode).toBe('running');
        room.absent.clear();
        room.delivers = () => true;
        guest.seat.openSocket();
        await passTime([host, guest], 4000);
        expect(guest.connection.getState()?.mode).toBe('running');
        expect(guest.events.rounds.at(-1)?.kept).toEqual([]);
    });

    it('keeps telling the host that its shape is not confirmed while every resend fails', async () => {
        const { room, host } = await openWorkshop([]);
        const showProblem = vi.spyOn(host.events, 'showProblem');
        room.losesSave = () => true;
        const stroke = host.connection.input.beginStroke();
        await host.connection.input.endStroke(toInk(7), stroke?.strokeId ?? '');
        await passTime([host], 6000);
        expect(showProblem.mock.calls.length).toBeGreaterThan(1);
        for (const [problem] of showProblem.mock.calls) {
            expect(problem).toMatchObject({ strokeId: stroke?.strokeId, isRetried: true });
        }
    });
});
