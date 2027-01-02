import { describe, expect, it } from 'vitest';

import { openRoom, play, upTo, valuesOf } from './play-simulated-move-list.ts';
import type { SimulatedMoveListRoom } from './simulated-move-list-room.ts';

const STOPPED = new Error('The player changed their mind.');

async function expectStillHosted(room: SimulatedMoveListRoom, lastNumber: number): Promise<void> {
    await room.advance(8_000);
    expect(room.hostName).toBe('ada');
    await play(room, ['ada', 'ben'], [lastNumber + 1, lastNumber + 2]);
    expect(valuesOf(room, 'ben')).toEqual(upTo(lastNumber + 2));
}

describe('a hand-over that the app stops', () => {
    it('does not begin under a signal that is already aborted', async () => {
        const room = await openRoom(['ada', 'ben']);
        const handOver = room.browser('ada').list.handOver({ principalId: 'ben', signal: AbortSignal.abort(STOPPED) });
        await expect(room.answer(handOver)).rejects.toBe(STOPPED);
        await expectStillHosted(room, 0);
    });

    it('ends while it waits for the next host', async () => {
        const room = await openRoom(['ada', 'ben']);
        await play(room, ['ada', 'ben'], [1, 2]);
        const controller = new AbortController();
        room.carry = ({ to }) => to === 'ben' ? [] : [10];
        void room.browser('ada').append(3, 'move 3');
        const handOver = room.browser('ada').list.handOver({ principalId: 'ben', signal: controller.signal });
        handOver.catch(() => {});
        await room.advance(1_000);
        controller.abort(STOPPED);
        room.carry = () => [10];
        await expect(room.answer(handOver)).rejects.toBe(STOPPED);
        await expectStillHosted(room, 3);
    });

    it('ends just before the appointment changes', async () => {
        const room = await openRoom(['ada', 'ben']);
        await play(room, ['ada', 'ben'], [1, 2]);
        const controller = new AbortController();
        room.directorRead = () => controller.abort(STOPPED);
        const handOver = room.browser('ada').list.handOver({ principalId: 'ben', signal: controller.signal });
        await expect(room.answer(handOver)).rejects.toBe(STOPPED);
        await expectStillHosted(room, 2);
    });

    it('comes about when the signal aborts after the appointment was asked for, and the game goes on', async () => {
        const room = await openRoom(['ada', 'ben', 'cy']);
        await play(room, ['ada', 'ben', 'cy'], [1, 2]);
        const controller = new AbortController();
        room.directorCommandSent = () => controller.abort(STOPPED);
        const handOver = room.browser('ada').list.handOver({ principalId: 'ben', signal: controller.signal });
        await expect(room.answer(handOver)).resolves.toEqual({ status: 'handed-over', principalId: 'ben' });
        await room.advance(8_000);
        expect(room.hostName).toBe('ben');
        await play(room, ['ada', 'ben', 'cy'], [3, 5]);
        expect(valuesOf(room, 'cy')).toEqual(upTo(5));
    });
});

describe('a closed list', () => {
    it('takes no further call and no part in the room', async () => {
        const room = await openRoom(['ada', 'ben']);
        const { list } = room.browser('ben');
        list.close();
        await expect(list.read(1)).rejects.toThrow(/closed/);
        await expect(list.handOver({ principalId: null })).rejects.toThrow(/closed/);
        expect(() => list.watch(() => {}, undefined)).toThrow(/closed/);
        expect(() => room.browser('ben').append(1, 'move 1')).toThrow(/closed/);
        room.leave('ada');
        await room.advance(90_000);
        expect(room.hostName).not.toBe('ben');
    });
});
