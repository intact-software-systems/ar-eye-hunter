import type { WorldMotion } from '../../../../apps/dropworks/src/challenges/challenge-world.ts';
import { decodeDrawingCheckpoint } from '../../../../apps/dropworks/src/drawing/drawing-checkpoint.ts';
import type { DrawingState } from '../../../../apps/dropworks/src/drawing/drawing-model.ts';
import { WorkshopConnection } from '../../../../apps/dropworks/src/multiplayer/workshop-connection.ts';
import { FakeWorkshopRoom, settleWorkshop } from './fake-workshop-room.ts';
import type { FakeWorkshopSeat } from './fake-workshop-room.ts';

/** What the board would show, as the connection told it. */
export class RecordedEvents implements WorkshopConnection.Events {
    readonly rounds: WorkshopConnection.Round[] = [];
    readonly problems: string[] = [];
    readonly shownProblems: WorkshopConnection.Problem[] = [];
    readonly motions: WorldMotion[] = [];
    incompatibles = 0;
    /** What the seat was told it waits for, each time. */
    readonly waitsFor: WorkshopConnection.Missing[] = [];
    /** How many waits had been shown when each end was told: an end is the last word on the seat. */
    readonly seatEnds: number[] = [];

    showRound(round: WorkshopConnection.Round): void {
        this.rounds.push(round);
    }

    showAppointment(): void {}

    showProblem(problem: WorkshopConnection.Problem): boolean {
        this.problems.push(problem.message);
        this.shownProblems.push(problem);
        return false;
    }

    showIncompatible(): void {
        this.incompatibles++;
    }

    showPreview(): void {}

    showMotion(motion: WorldMotion): void {
        this.motions.push(motion);
    }

    showWaiting(missing: WorkshopConnection.Missing): void {
        this.waitsFor.push(missing);
    }

    stopWaitingForConnection(): void {
        if (this.waitsFor.at(-1) === 'connection') {
            this.waitsFor.push('host');
        }
    }

    get waits(): number {
        return this.waitsFor.length;
    }

    showSeatEnded(): void {
        this.seatEnds.push(this.waits);
    }
}

export interface OpenedSeat {
    readonly seat: FakeWorkshopSeat;
    readonly connection: WorkshopConnection;
    readonly events: RecordedEvents;
    /** Ends the page: the seat stops listening and leaves, as a reload or a closed tab does. */
    close(): void;
}

export async function openSeat(room: FakeWorkshopRoom, sessionId: string): Promise<OpenedSeat> {
    const seat = room.connect(sessionId, 'pottery');
    const events = new RecordedEvents();
    const page = new AbortController();
    const connection = new WorkshopConnection({ ...seat.dependencies, events, signal: page.signal });
    await connection.start();
    await settleWorkshop();
    return { seat, connection, events, close: () => page.abort() };
}

/** The host opens the room first, then each guest joins its round; other sessions in the room stay silent. */
export async function openWorkshop(
    guests: readonly string[],
    silent: readonly string[] = [],
    links: FakeWorkshopRoom.Links = 'none'
): Promise<{ room: FakeWorkshopRoom; host: OpenedSeat; guests: OpenedSeat[]; }> {
    const room = new FakeWorkshopRoom(['host', ...guests, ...silent]);
    room.links = links;
    const host = await openSeat(room, 'host');
    const opened: OpenedSeat[] = [];
    for (const guest of guests) {
        opened.push(await openSeat(room, guest));
    }
    return { room, host, guests: opened };
}

export function readSavedDrawing(room: FakeWorkshopRoom): DrawingState | undefined {
    return decodeDrawingCheckpoint(room.getSavedCheckpoint()?.value).right;
}
