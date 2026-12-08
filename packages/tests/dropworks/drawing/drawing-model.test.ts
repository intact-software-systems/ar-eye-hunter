import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';
import {
    describe,
    expect,
    it
} from 'vitest';

import { decodeDrawingEvent } from '../../../../apps/dropworks/src/drawing/drawing-event.ts';
import type { DrawingEventRejection } from '../../../../apps/dropworks/src/drawing/drawing-event.ts';
import {
    applyDrawingEvent,
    createEmptyDrawing
} from '../../../../apps/dropworks/src/drawing/drawing-model.ts';
import type {
    DrawingRuleRejection,
    DrawingSeat,
    DrawingState
} from '../../../../apps/dropworks/src/drawing/drawing-model.ts';

type DrawingRejection = DrawingEventRejection | DrawingRuleRejection;

/** Applies a wire event the way the workshop host does: decode first, then the drawing rules. */
function apply(state: DrawingState, event: ApiJsonObject, actor: DrawingSeat): Either<DrawingRejection, DrawingState> {
    return decodeDrawingEvent(event).flatMap(
        (rejection) => Either.ofLeft<DrawingRejection, DrawingState>(rejection),
        (decoded) => applyDrawingEvent(state, decoded, actor)
    );
}

function accept(state: DrawingState, event: ApiJsonObject, actor: DrawingSeat): DrawingState {
    const next = apply(state, event, actor);
    expect(next.left).toBeUndefined();
    return next.right!;
}

describe('Dropworks drawing', () => {
    it('binds a finish to one reserved session and lets the same player undo after reconnect', () => {
        const host = { principalId: 'host', sessionId: 'h' };
        const player = { principalId: 'player', sessionId: 'p' };
        const start = accept(createEmptyDrawing(), { kind: 'activate', board: 'drawbridge', attempt: 1, seed: [] }, host);
        const reserved = accept(start, { kind: 'reserve', attempt: 1, strokeId: 'a', ...player }, host);
        const finish = { kind: 'finish', attempt: 1, strokeId: 'a', style: 'chalk', packed: [0, 900] };
        expect(apply(reserved, finish, host).left).toBe('not-reservation-holder');
        const accepted = accept(reserved, finish, player);
        expect(accepted.strokes.map((stroke) => stroke.owner)).toEqual(['player']);
        const undo = { kind: 'undo', attempt: 1, strokeId: 'a' };
        expect(apply(accepted, undo, host).left).toBe('not-latest-own-stroke');
        expect(accept(accepted, undo, { ...player, sessionId: 'renewed' }).strokes).toEqual([]);
        const frozen = accept(accepted, { kind: 'freeze', attempt: 1, expectedSequence: 3 }, host);
        expect(apply(frozen, undo, player).left).toBe('board-frozen');
    });

    it('rejects ink outside the board and fields the event kind does not define', () => {
        const host = { principalId: 'host', sessionId: 'h' };
        const start = accept(createEmptyDrawing(), { kind: 'activate', board: 'drawbridge', attempt: 1, seed: [] }, host);
        const reserved = accept(start, { kind: 'reserve', attempt: 1, strokeId: 'a', ...host }, host);
        const finish = { kind: 'finish', attempt: 1, strokeId: 'a', style: 'chalk', packed: [0, 900] };
        expect(apply(reserved, { ...finish, packed: [0, 901] }, host).left).toBe('malformed-event');
        expect(apply(reserved, { ...finish, packed: [0] }, host).left).toBe('malformed-event');
        expect(apply(reserved, { ...finish, style: 'crayon' }, host).left).toBe('malformed-event');
        expect(apply(reserved, { ...finish, owner: 'someone-else' }, host).left).toBe('malformed-event');
        expect(apply(reserved, finish, host).right?.strokes).toHaveLength(1);
    });

    it('arbitrates the last slot, preserves stroke ordering, and releases an unfinished reservation before freezing', () => {
        const host = { principalId: 'host', sessionId: 'host-session' };
        const seed = Array.from({ length: 15 }, (_, n) => ({
            strokeId: 'seed-' + n,
            owner: host.principalId,
            style: 'paint',
            packed: [10, 20, 30, 40]
        }));
        const start = accept(createEmptyDrawing(), { kind: 'activate', board: 'drawbridge', attempt: 4, seed }, host);
        const reserve = { kind: 'reserve', attempt: 4, strokeId: 'sixteenth', principalId: 'guest', sessionId: 'first' };
        const granted = accept(start, reserve, host);
        expect(apply(granted, { ...reserve, strokeId: 'loser', principalId: 'other' }, host).left).toBe('board-full');
        expect(apply(granted, { kind: 'freeze', attempt: 4, expectedSequence: 2 }, host).left).toBe('freeze-not-ready');
        const released = accept(granted, { kind: 'release', attempt: 4, strokeId: 'sixteenth' }, host);
        const frozen = accept(released, { kind: 'freeze', attempt: 4, expectedSequence: released.sequence }, host);
        expect(frozen).toMatchObject({ frozen: true, reservations: [], strokes: seed });
        expect(apply(frozen, { kind: 'undo', attempt: 4, strokeId: 'seed-14' }, host).left).toBe('board-frozen');
        expect(apply(granted, { kind: 'undo', attempt: 4, strokeId: 'seed-8' }, host).left).toBe('not-latest-own-stroke');
    });

    it('an empty board still fits a room save after drawing and undoing many strokes', () => {
        const artist = { principalId: 'artist', sessionId: 'phone' };
        let board = accept(createEmptyDrawing(), { kind: 'activate', board: 'pottery', attempt: 1, seed: [] }, artist);
        for (let n = 0; n < 1800; n++) {
            const strokeId = crypto.randomUUID();
            board = accept(board, { kind: 'reserve', attempt: 1, ...artist, strokeId }, artist);
            board = accept(board, { kind: 'finish', attempt: 1, strokeId, style: 'chalk', packed: [0, 0] }, artist);
            board = accept(board, { kind: 'undo', attempt: 1, strokeId }, artist);
        }
        expect(board.strokes).toEqual([]);
        expect(new TextEncoder().encode(JSON.stringify(board)).length).toBeLessThan(64 * 1024);
    });
});
