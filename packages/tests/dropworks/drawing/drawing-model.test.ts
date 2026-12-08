import {
    describe,
    expect,
    it
} from 'vitest';

import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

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

const host = { principalId: 'host', sessionId: 'host-session' };

/** Applies a wire event the way the workshop host does: decode first, then the drawing rules. */
function apply(state: DrawingState, event: ApiJsonObject, actor: DrawingSeat): Either<DrawingRejection, DrawingState> {
    return decodeDrawingEvent(event).flatMap(
        (rejection) => Either.ofLeft<DrawingRejection, DrawingState>(rejection),
        (decoded) => applyDrawingEvent(state, decoded, actor)
    );
}

function accept(state: DrawingState, event: ApiJsonObject, actor: DrawingSeat): DrawingState {
    return apply(state, event, actor).fold(
        (rejection) => {
            throw new Error('Expected the drawing to accept ' + String(event.kind) + ', got ' + rejection);
        },
        (next) => next
    );
}

/** A pottery board with one finished stroke, frozen at sequence 4 and waiting for the host's result. */
function createFrozenPottery(): DrawingState {
    const activated = accept(createEmptyDrawing(), { kind: 'activate', board: 'pottery', attempt: 1, seed: [] }, host);
    const reserved = accept(activated, { kind: 'reserve', attempt: 1, strokeId: 'weight', ...host }, host);
    const finished = accept(reserved, { kind: 'finish', attempt: 1, strokeId: 'weight', style: 'paint', packed: [920, 670] }, host);
    return accept(finished, { kind: 'freeze', attempt: 1, expectedSequence: 3 }, host);
}

describe('Dropworks drawing edits', () => {
    it('binds a finish to one reserved session and lets the same player undo after reconnect', () => {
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

    it('arbitrates the last slot, preserves stroke ordering, and releases an unfinished reservation before freezing', () => {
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
});

describe('Dropworks drawing room save', () => {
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

describe('Dropworks drawing activation and results', () => {
    it('activates a known board once and refuses a seed that repeats a stroke', () => {
        const stroke = { strokeId: 'seed', owner: 'host', style: 'pencil', packed: [100, 200] };
        const activate = { kind: 'activate', board: 'train', attempt: 2, seed: [stroke] };
        expect(apply(createEmptyDrawing(), { ...activate, board: 'castle' }, host).left).toBe('unknown-board');
        expect(apply(createEmptyDrawing(), { ...activate, board: 'postcard1-orchard-12' }, host).left).toBe('unknown-board');
        expect(apply(createEmptyDrawing(), { ...activate, seed: [stroke, { ...stroke, owner: 'guest' }] }, host).left)
            .toBe('duplicate-stroke');
        const active = accept(createEmptyDrawing(), activate, host);
        expect(active).toMatchObject({ attempt: 2, board: 'train', sequence: 1, strokes: [stroke] });
        expect(apply(active, activate, host).left).toBe('already-active');
    });

    it('records the host result once for the frozen run and keeps its final motion', () => {
        const frozen = createFrozenPottery();
        const motion = { props: { shutter: [6.65, 5.35, -1.5, true], vase: [10.55, 2.55, 0, true] }, ink: [[9.2, 6.7, 0.1, true]] };
        const result = { kind: 'result', attempt: 1, frozenSequence: 4, result: 'sheltered', motion };
        const finished = accept(frozen, result, host);
        expect(finished).toMatchObject({ result: 'sheltered', motion, sequence: 5, frozen: true, frozenSequence: 4 });
        expect(apply(finished, { ...result, result: 'unprotected' }, host).left).toBe('result-not-due');
    });

    it('refuses a result that is early, stale, foreign to the board or sized for other ink', () => {
        const frozen = createFrozenPottery();
        const motion = { props: {}, ink: [[9.2, 6.7, 0.1, true]] };
        const result = { kind: 'result', attempt: 1, frozenSequence: 4, result: 'sheltered', motion };
        const drawing = accept(createEmptyDrawing(), { kind: 'activate', board: 'pottery', attempt: 1, seed: [] }, host);
        expect(apply(drawing, { ...result, frozenSequence: 0 }, host).left).toBe('result-not-due');
        expect(apply(frozen, { ...result, attempt: 2 }, host).left).toBe('result-not-due');
        expect(apply(frozen, { ...result, frozenSequence: 3 }, host).left).toBe('result-not-due');
        expect(apply(frozen, { ...result, result: 'berthed' }, host).left).toBe('unknown-result');
        expect(apply(frozen, { ...result, motion: { props: {}, ink: [] } }, host).left).toBe('motion-mismatch');
        expect(apply(frozen, { ...result, motion: { props: {}, ink: [[9.2, 6.7, 0.1, true], [1, 1, 0, true]] } }, host).left)
            .toBe('motion-mismatch');
    });
});
