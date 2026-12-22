import { expect } from 'vitest';

import type { DrawingInk } from '../../../../apps/dropworks/src/drawing/ink.ts';
import type { WorkshopPacket } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { settleWorkshop } from './fake-workshop-room.ts';
import type { FakeWorkshopRoom } from './fake-workshop-room.ts';
import { readSavedDrawing } from './open-workshop-seats.ts';
import type { OpenedSeat } from './open-workshop-seats.ts';

/** Ink whose one point tells the drawings of a test apart. */
export function toInk(mark: number): DrawingInk {
    return { style: 'paint', packed: [mark, 100] };
}

/** Draws one shape and lifts the pen, as a player does; the answer settles once the input is done with it. */
export function draw(seat: OpenedSeat, mark: number): Promise<void> {
    const stroke = seat.connection.input.beginStroke();
    if (stroke === undefined) {
        throw new Error('Expected the pointer to be captured.');
    }
    return seat.connection.input.endStroke(toInk(mark), stroke.strokeId);
}

/** The marks of the saved drawing in the order it holds them, without the ink the room opened with. */
export function readSavedMarks(room: FakeWorkshopRoom): number[] {
    return (readSavedDrawing(room)?.strokes ?? []).slice(1).map((stroke) => stroke.packed[0]);
}

/** Runs the seats' heartbeats side by side for a while. */
export async function passTime(seats: readonly OpenedSeat[], ms: number): Promise<void> {
    for (let passed = 0; passed < ms; passed += 500) {
        for (const { seat } of seats) {
            await seat.timers.advance(500);
        }
        await settleWorkshop();
    }
}

export function readActions(room: FakeWorkshopRoom, from: string): WorkshopPacket.Action[] {
    return room.sent.flatMap((sent) => sent.from === from && sent.packet.type === 'action' ? [sent.packet] : []);
}

/** The room's first director hands the round to another seat. */
export async function appoint(room: FakeWorkshopRoom, host: OpenedSeat, seat: string): Promise<void> {
    const command = {
        operation: 'appoint',
        targetPrincipalId: seat,
        targetSessionId: seat,
        expectedDirectorEpoch: 1
    } as const;
    await host.seat.dependencies.rallar.rooms.changeDirector(room.roomRef, command, 'appoint-' + seat);
}

/** Lets the heartbeats run until the seat's input is free, and stops at that moment. */
export async function passUntilFree(seats: readonly OpenedSeat[], input: OpenedSeat['connection']['input']): Promise<void> {
    for (let turn = 0; turn < 2000 && input.pending !== null; turn++) {
        if (turn % 20 === 0) {
            await Promise.all(seats.map(({ seat }) => seat.timers.advance(100)));
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(input.pending).toBeNull();
}

/** The guest hears nothing of the host, which still hears the guest. */
export const LOSE_HOST_ANSWERS: FakeWorkshopRoom['delivers'] = (sent, to) => !(sent.from === 'host' && to === 'guest');
