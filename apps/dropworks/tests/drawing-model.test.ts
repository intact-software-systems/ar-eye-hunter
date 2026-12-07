import { describe, expect, it } from 'vitest';
import { applyDrawingEvent, emptyDrawing } from '../src/drawing/drawing-model.ts';

describe('Dropworks drawing', () => {
    it('binds a finish to one reserved session and lets the same player undo after reconnect', () => {
        const host = { principalId: 'host', sessionId: 'h' };
        const player = { principalId: 'player', sessionId: 'p' };
        const start = applyDrawingEvent(emptyDrawing(), { kind: 'activate', board: 'drawbridge', attempt: 1, seed: [] }, host)!;
        const reserved = applyDrawingEvent(start, { kind: 'reserve', attempt: 1, strokeId: 'a', ...player }, host)!;
        const finish = { kind: 'finish', attempt: 1, strokeId: 'a', style: 'chalk', packed: [0, 900] };
        expect(applyDrawingEvent(reserved, finish, host)).toBeNull();
        expect(applyDrawingEvent(reserved, { ...finish, packed: [0, 901] }, player)).toBeNull();
        const accepted = applyDrawingEvent(reserved, finish, player)!;
        expect(accepted.strokes.map(stroke => stroke.owner)).toEqual(['player']);
        const undo = { kind: 'undo', attempt: 1, strokeId: 'a' };
        expect(applyDrawingEvent(accepted, undo, host)).toBeNull();
        expect(applyDrawingEvent(accepted, undo, { ...player, sessionId: 'renewed' })?.strokes).toEqual([]);
        const frozen = applyDrawingEvent(accepted, { kind: 'freeze', attempt: 1, expectedSequence: 3 }, host)!;
        expect(applyDrawingEvent(frozen, undo, player)).toBeNull();
    });
});

it('arbitrates the last slot, preserves stroke ordering, and seals a discarded board with open reservations', () => {
    const host = { principalId: 'host', sessionId: 'host-session' };
    const seed = Array.from({ length: 15 }, (_, n) => ({
        strokeId: 'seed-' + n, owner: host.principalId, style: 'paint', packed: [10, 20, 30, 40]
    }));
    const start = applyDrawingEvent(emptyDrawing(), { kind: 'activate', board: 'drawbridge', attempt: 4, seed }, host)!;
    const reserve = { kind: 'reserve', attempt: 4, strokeId: 'sixteenth', principalId: 'guest', sessionId: 'first' };
    const granted = applyDrawingEvent(start, reserve, host)!;
    expect(applyDrawingEvent(granted, { ...reserve, strokeId: 'loser', principalId: 'other' }, host)).toBeNull();
    expect(applyDrawingEvent(granted, { kind: 'freeze', attempt: 4, expectedSequence: 2 }, host)).toBeNull();
    expect(applyDrawingEvent(granted, { kind: 'abandon', attempt: 4, expectedSequence: 1 }, host)).toBeNull();
    const closed = applyDrawingEvent(granted, { kind: 'abandon', attempt: 4, expectedSequence: 2 }, host)!;
    expect(closed).toMatchObject({ frozen: true, abandoned: true, sequence: 3, reservations: [], strokes: seed });
    expect(applyDrawingEvent(closed, { kind: 'undo', attempt: 4, strokeId: 'seed-14' }, host)).toBeNull();
    expect(applyDrawingEvent(granted, { kind: 'undo', attempt: 4, strokeId: 'seed-8' }, host)).toBeNull();
});

it('an empty board still fits a room save after drawing and undoing many strokes', () => {
    const artist = { principalId: 'artist', sessionId: 'phone' };
    let board = applyDrawingEvent(emptyDrawing(), { kind: 'activate', board: 'pottery', attempt: 1, seed: [] }, artist)!;
    for (let n = 0; n < 1800; n++) {
        const strokeId = crypto.randomUUID();
        board = applyDrawingEvent(board, { kind: 'reserve', attempt: 1, ...artist, strokeId }, artist)!;
        board = applyDrawingEvent(board, { kind: 'finish', attempt: 1, strokeId, style: 'chalk', packed: [0, 0] }, artist)!;
        board = applyDrawingEvent(board, { kind: 'undo', attempt: 1, strokeId }, artist)!;
    }
    expect(board.strokes).toEqual([]);
    expect(new TextEncoder().encode(JSON.stringify(board)).length).toBeLessThan(64 * 1024);
});
