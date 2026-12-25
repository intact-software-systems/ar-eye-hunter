import { Either } from '@shared/resilience/Either.ts';
import { isOneLine } from '../challenges/one-line.ts';

import { resolveChallenge } from '../challenges/challenge-catalog.ts';
import type { WorldMotion } from '../challenges/challenge-world.ts';
import type {
    DrawingActivateEvent,
    DrawingContribution,
    DrawingEvent,
    DrawingFinishEvent,
    DrawingFreezeEvent,
    DrawingReleaseEvent,
    DrawingReserveEvent,
    DrawingResultEvent,
    DrawingUndoEvent
} from './drawing-event.ts';
import { MAX_SHAPES } from './ink.ts';
import type { DrawingStroke } from './ink.ts';

export interface DrawingSeat {
    readonly principalId: string;
    readonly sessionId: string;
}

export interface DrawingReservation extends DrawingSeat {
    readonly strokeId: string;
}

/** The persisted room drawing; `motion` stays null until the host commits a result. */
export interface DrawingState {
    readonly attempt: number;
    readonly board: string;
    readonly result: string;
    readonly motion: WorldMotion | null;
    readonly sequence: number;
    readonly frozen: boolean;
    readonly frozenSequence: number;
    readonly strokes: readonly DrawingStroke[];
    readonly reservations: readonly DrawingReservation[];
}

export type DrawingRuleRejection =
    | 'already-active'
    | 'board-frozen'
    | 'board-full'
    | 'duplicate-stroke'
    | 'freeze-not-ready'
    | 'motion-mismatch'
    | 'not-latest-own-stroke'
    | 'not-reservation-holder'
    | 'reservation-taken'
    | 'result-not-due'
    | 'stale-attempt'
    | 'stale-sequence'
    | 'unknown-board'
    | 'unknown-result'
    | 'unreserved-stroke';

export function createEmptyDrawing(): DrawingState {
    return {
        attempt: 0,
        board: '',
        result: '',
        motion: null,
        sequence: 0,
        frozen: false,
        frozenSequence: 0,
        strokes: [],
        reservations: []
    };
}

/** Every place on the board is taken by a stroke or a reservation. */
export function isBoardFull(state: DrawingState): boolean {
    return state.strokes.length + state.reservations.length >= (isOneLine(state.board) ? 1 : MAX_SHAPES);
}

/** The drawing holds a place for the stroke; a seat without a drawing sees none. */
export function isReserved(state: DrawingState | undefined, strokeId: string): boolean {
    return (state?.reservations ?? []).some((held) => held.strokeId === strokeId);
}

/** The drawing shows a finished stroke as the player's own, or no longer shows an undone one. */
export function isEditShown(state: DrawingState | undefined, edit: DrawingContribution, principalId: string): boolean {
    const isShown = (state?.strokes ?? []).some((stroke) =>
        stroke.strokeId === edit.strokeId && stroke.owner === principalId
    );
    return isShown === (edit.kind === 'finish');
}

/** The caller authorizes host commands and supplies the authenticated seat. */
export function applyDrawingEvent(
    state: DrawingState,
    event: DrawingEvent,
    actor: DrawingSeat
): Either<DrawingRuleRejection, DrawingState> {
    if (event.kind === 'result') {
        return applyDrawingResult(state, event);
    }
    if (state.frozen) {
        return Either.ofLeft('board-frozen');
    }
    if (event.kind === 'activate') {
        return applyDrawingActivation(state, event);
    }
    if (state.attempt === 0 || event.attempt !== state.attempt) {
        return Either.ofLeft('stale-attempt');
    }
    switch (event.kind) {
        case 'freeze':
            return applyDrawingFreeze(state, event);
        case 'reserve':
            return applyDrawingReservation(state, event);
        case 'release':
            return applyDrawingRelease(state, event);
        case 'finish':
            return applyDrawingFinish(state, event, actor);
        case 'undo':
            return applyDrawingUndo(state, event, actor);
    }
}

function applyDrawingResult(
    state: DrawingState,
    event: DrawingResultEvent
): Either<DrawingRuleRejection, DrawingState> {
    if (
        event.attempt !== state.attempt || !state.frozen || state.result !== '' ||
        event.frozenSequence !== state.frozenSequence
    ) {
        return Either.ofLeft('result-not-due');
    }
    if (!Object.hasOwn(resolveChallenge(state.board)?.results ?? {}, event.result)) {
        return Either.ofLeft('unknown-result');
    }
    if (event.motion.ink.length !== state.strokes.length) {
        return Either.ofLeft('motion-mismatch');
    }
    return Either.ofRight({ ...state, sequence: state.sequence + 1, result: event.result, motion: event.motion });
}

function applyDrawingActivation(
    state: DrawingState,
    event: DrawingActivateEvent
): Either<DrawingRuleRejection, DrawingState> {
    if (state.sequence !== 0) {
        return Either.ofLeft('already-active');
    }
    if (resolveChallenge(event.board) === undefined) {
        return Either.ofLeft('unknown-board');
    }
    if (isOneLine(event.board) && event.seed.length > 1) {
        return Either.ofLeft('board-full');
    }
    if (new Set(event.seed.map((stroke) => stroke.strokeId)).size !== event.seed.length) {
        return Either.ofLeft('duplicate-stroke');
    }
    return Either.ofRight({
        ...state,
        sequence: state.sequence + 1,
        attempt: event.attempt,
        board: event.board,
        strokes: event.seed
    });
}

function applyDrawingFreeze(
    state: DrawingState,
    event: DrawingFreezeEvent
): Either<DrawingRuleRejection, DrawingState> {
    if (event.expectedSequence !== state.sequence) {
        return Either.ofLeft('stale-sequence');
    }
    if (state.strokes.length === 0 || state.reservations.length > 0) {
        return Either.ofLeft('freeze-not-ready');
    }
    const sequence = state.sequence + 1;
    return Either.ofRight({ ...state, sequence, frozen: true, frozenSequence: sequence });
}

function applyDrawingReservation(
    state: DrawingState,
    event: DrawingReserveEvent
): Either<DrawingRuleRejection, DrawingState> {
    const { strokeId, principalId, sessionId } = event;
    if (state.strokes.some((stroke) => stroke.strokeId === strokeId)) {
        return Either.ofLeft('duplicate-stroke');
    }
    if (isBoardFull(state)) {
        return Either.ofLeft('board-full');
    }
    if (state.reservations.some((held) => held.principalId === principalId || held.strokeId === strokeId)) {
        return Either.ofLeft('reservation-taken');
    }
    return Either.ofRight({
        ...state,
        sequence: state.sequence + 1,
        reservations: [...state.reservations, { strokeId, principalId, sessionId }]
    });
}

function applyDrawingRelease(
    state: DrawingState,
    event: DrawingReleaseEvent
): Either<DrawingRuleRejection, DrawingState> {
    const reservation = state.reservations.find((held) => held.strokeId === event.strokeId);
    if (reservation === undefined) {
        return Either.ofLeft('unreserved-stroke');
    }
    return Either.ofRight({
        ...state,
        sequence: state.sequence + 1,
        reservations: state.reservations.filter((held) => held !== reservation)
    });
}

function applyDrawingFinish(
    state: DrawingState,
    event: DrawingFinishEvent,
    actor: DrawingSeat
): Either<DrawingRuleRejection, DrawingState> {
    const reservation = state.reservations.find((held) => held.strokeId === event.strokeId);
    if (reservation === undefined) {
        return Either.ofLeft('unreserved-stroke');
    }
    if (reservation.principalId !== actor.principalId || reservation.sessionId !== actor.sessionId) {
        return Either.ofLeft('not-reservation-holder');
    }
    return Either.ofRight({
        ...state,
        sequence: state.sequence + 1,
        reservations: state.reservations.filter((held) => held !== reservation),
        strokes: [
            ...state.strokes,
            { strokeId: event.strokeId, owner: actor.principalId, style: event.style, packed: event.packed }
        ]
    });
}

function applyDrawingUndo(
    state: DrawingState,
    event: DrawingUndoEvent,
    actor: DrawingSeat
): Either<DrawingRuleRejection, DrawingState> {
    const latest = state.strokes.findLast((stroke) => stroke.owner === actor.principalId);
    if (latest === undefined || latest.strokeId !== event.strokeId) {
        return Either.ofLeft('not-latest-own-stroke');
    }
    return Either.ofRight({
        ...state,
        sequence: state.sequence + 1,
        strokes: state.strokes.filter((stroke) => stroke !== latest)
    });
}
