import type { GroupPresenceSession, GroupSnapshot } from '@shared/api/group-types.ts';
import type { Either } from '@shared/resilience/Either.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import type { DrawingState } from '../drawing/drawing-model.ts';
import type { DrawingStroke } from '../drawing/ink.ts';
import type { WorkshopDrawing } from './workshop-drawing.ts';
import type { WorkshopCommand, WorkshopPacket } from './workshop-protocol.ts';
import type { WorkshopRound } from './workshop-round.ts';
import type { WorkshopTransport } from './workshop-transport.ts';

export namespace WorkshopRole {
    /** The round a seat shows: the host's control state with the drawing's confirmed ink. */
    export interface State extends Readonly<WorkshopRound.State> {
        readonly strokes: readonly DrawingStroke[];
    }

    /** Runs one operation after every operation queued before it; a thrown failure is reported, not rethrown to the queue. */
    export type Enqueue = <T>(operation: () => Promise<T>) => Promise<T>;

    /** The drawing a reconnect restored for this appointment and the join that reconnect announced. */
    export interface Attachment {
        readonly drawing: WorkshopDrawing;
        readonly join: number;
    }

    /** A command the host did not apply: the connection dropped, or the host opened another attempt first. */
    export type CommandRejection = 'drawing-interrupted' | 'attempt-changed';

    export interface Dependencies {
        readonly director: WorkshopDrawing.Director;
        readonly own: string;
        readonly session: { snapshot(): GroupSnapshot | undefined; };
        readonly transport: Pick<WorkshopTransport, 'sendControl' | 'sendLive'>;
        readonly enqueue: Enqueue;
        /** Queues what this seat's own player asked for: its failure is not tried again unless the edit is kept. */
        readonly enqueueAction: Enqueue;
        /** The clock the seat's heartbeat runs on. */
        readonly clock: Pick<Timers, 'nowMs'>;
        readonly signal: AbortSignal;
        /** The seat shows this round; `changed` is false when only the roster note or liveness changed. */
        readonly rendered: (state: State, changed: boolean) => void;
        /** The drawing refused a read or an edit; the connection decides what the player is told. */
        readonly rejected: (rejection: WorkshopDrawing.Rejection) => void;
    }
}

/** What the connection asks of the seat's role under one director appointment. */
export interface WorkshopRole {
    readonly isHost: boolean;
    readonly director: WorkshopDrawing.Director;
    getState(): WorkshopRole.State | undefined;
    getDrawing(): WorkshopDrawing | undefined;
    /** The attempt this seat works in; a guest moves to a new one only once the host's state names it. */
    getDrawingAttempt(): number;
    getJoin(): number | undefined;
    isConnected(): boolean;
    attach(attachment: WorkshopRole.Attachment): Promise<void>;
    /** Stops serving the drawing until the next attach; pending commands are refused. */
    detach(): void;
    /** A newer appointment replaced this one: nothing it started may change the round any more. */
    retire(): void;
    receive(packet: WorkshopPacket.Control | WorkshopPacket.Motion, seat: GroupPresenceSession): void;
    submit(command: WorkshopCommand): Promise<Either<WorkshopRole.CommandRejection, null>>;
    render(changed: boolean): void;
}

/** The round to show, once the control state and the drawing name the same attempt and the seat plays in it. */
export function toWorkshopState(
    control: WorkshopRound.State | undefined,
    drawing: DrawingState,
    own: string
): WorkshopRole.State | undefined {
    if (control === undefined || !control.players.includes(own) || control.epoch !== drawing.attempt) {
        return undefined;
    }
    return { ...control, strokes: drawing.strokes };
}

/** Reads the drawing again; a checkpoint this build cannot restore is reported and answered as false. */
export async function refreshWorkshopDrawing(
    drawing: WorkshopDrawing,
    rejected: WorkshopRole.Dependencies['rejected']
): Promise<boolean> {
    const read = await drawing.refresh();
    if (read.left !== undefined) {
        rejected(read.left);
    }
    return read.right !== undefined;
}

/** Reads the drawing again when a peer saw a later sequence than it holds; false when that read failed. */
export async function catchUpWorkshopDrawing(
    drawing: WorkshopDrawing,
    sequence: number,
    rejected: WorkshopRole.Dependencies['rejected']
): Promise<boolean> {
    return sequence <= drawing.state.sequence || await refreshWorkshopDrawing(drawing, rejected);
}

export function findWorkshopSeat(
    session: WorkshopRole.Dependencies['session'],
    sessionId: string
): GroupPresenceSession | undefined {
    return session.snapshot()?.activeSessions.find((seat) => seat.sessionId === sessionId);
}
