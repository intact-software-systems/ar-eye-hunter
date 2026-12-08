import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { DrawingState } from '../drawing/drawing-model.ts';
import type { DrawingStroke } from '../drawing/ink.ts';

export namespace WorkshopRound {
    export type Mode = 'drawing' | 'running' | 'finished';

    /** The workshop connection publishes this object by reference as its control state, so it changes in place. */
    export interface State {
        board: string;
        epoch: number;
        revision: number;
        mode: Mode;
        ready: string[];
        players: string[];
        seen: Record<string, number>;
        frozenSequence: number;
        result: string;
    }

    export interface Vote {
        readonly sender: string;
        readonly ready: boolean;
        readonly sequence: number;
        readonly drawing: DrawingState;
    }

    export interface BoardCommand {
        readonly kind: 'board';
        readonly epoch: number;
        readonly board: string;
    }

    export interface EditCommand {
        readonly kind: 'edit';
        readonly epoch: number;
    }

    export type AttemptCommand = BoardCommand | EditCommand;

    export interface Attempt {
        readonly epoch: number;
        readonly board: string;
        readonly seed: readonly DrawingStroke[];
    }

    export type Rejection = 'malformed-command' | 'not-host' | 'stale-epoch' | 'drawing-not-frozen';
}

/** Host-side round rules: who plays, who is ready, when the drawing freezes and which attempt comes next. */
export class WorkshopRound {
    readonly state: WorkshopRound.State;
    private readonly hostSessionId: string;

    constructor(board: string, hostSessionId: string) {
        this.hostSessionId = hostSessionId;
        this.state = {
            board,
            epoch: 1,
            revision: 0,
            mode: 'drawing',
            ready: [],
            players: [hostSessionId],
            seen: {},
            frozenSequence: 0,
            result: ''
        };
    }

    restore(drawing: DrawingState): void {
        Object.assign(this.state, {
            board: drawing.board,
            epoch: drawing.attempt,
            ready: [],
            seen: {},
            players: [this.hostSessionId],
            frozenSequence: drawing.frozenSequence,
            result: drawing.result,
            mode: toWorkshopMode(drawing)
        });
    }

    /** A player that joins again starts unready. */
    withdrawVote(sender: string): void {
        this.state.ready = this.state.ready.filter((id) => id !== sender);
    }

    /** The host committed the frozen run's outcome. */
    finish(result: string): void {
        this.state.mode = 'finished';
        this.state.result = result;
    }

    replacePlayersAndPruneVotes(players: string[]): void {
        this.state.players = players;
        this.state.ready = this.state.ready.filter((id) => players.includes(id));
    }

    vote(vote: WorkshopRound.Vote): void {
        if (!this.isCountable(vote)) {
            return;
        }
        this.withdrawVote(vote.sender);
        if (vote.ready) {
            this.state.ready.push(vote.sender);
        }
    }

    canFreeze(drawing: DrawingState): boolean {
        const state = this.state;
        return state.mode === 'drawing' && drawing.attempt === state.epoch && !drawing.frozen &&
            drawing.strokes.length > 0 &&
            drawing.reservations.length === 0 && state.players.includes(this.hostSessionId) &&
            state.players.every((id) => state.ready.includes(id));
    }

    computeNextAttempt(
        sender: string,
        command: WorkshopRound.AttemptCommand,
        drawing: DrawingState
    ): Either<WorkshopRound.Rejection, WorkshopRound.Attempt> {
        if (sender !== this.hostSessionId) {
            return Either.ofLeft('not-host');
        }
        if (command.epoch !== this.state.epoch) {
            return Either.ofLeft('stale-epoch');
        }
        // The drawing's activation owns the known-board rule, so the host advances only once it accepts the board.
        if (command.kind === 'board') {
            return Either.ofRight({ epoch: command.epoch + 1, board: command.board, seed: [] });
        }
        return drawing.frozen
            ? Either.ofRight({ epoch: command.epoch + 1, board: this.state.board, seed: drawing.strokes })
            : Either.ofLeft('drawing-not-frozen');
    }

    freeze(drawing: DrawingState): void {
        if (!drawing.frozen || drawing.attempt !== this.state.epoch) {
            return;
        }
        this.state.mode = 'running';
        this.state.frozenSequence = drawing.frozenSequence;
    }

    private isCountable(vote: WorkshopRound.Vote): boolean {
        const { sender, ready, sequence, drawing } = vote;
        const state = this.state;
        if (
            state.mode !== 'drawing' || drawing.attempt !== state.epoch || !state.players.includes(sender) ||
            drawing.frozen
        ) {
            return false;
        }
        if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > drawing.sequence) {
            return false;
        }
        return !ready ||
            (drawing.strokes.length > 0 && !drawing.reservations.some((held) => held.sessionId === sender));
    }
}

/** Decodes the board-change and edit-and-retry commands a player sends to the host. */
export function decodeWorkshopAttemptCommand(
    value: unknown
): Either<WorkshopRound.Rejection, WorkshopRound.AttemptCommand> {
    if (!isApiJsonObject(value) || typeof value.epoch !== 'number' || !Number.isSafeInteger(value.epoch)) {
        return Either.ofLeft('malformed-command');
    }
    if (value.kind === 'board' && typeof value.board === 'string') {
        return Either.ofRight({ kind: 'board', epoch: value.epoch, board: value.board });
    }
    if (value.kind === 'edit') {
        return Either.ofRight({ kind: 'edit', epoch: value.epoch });
    }
    return Either.ofLeft('malformed-command');
}

function toWorkshopMode(drawing: DrawingState): WorkshopRound.Mode {
    if (drawing.result !== '') {
        return 'finished';
    }
    return drawing.frozen ? 'running' : 'drawing';
}
