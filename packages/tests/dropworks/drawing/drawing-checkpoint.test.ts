import {
    describe,
    expect,
    it
} from 'vitest';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import {
    decodeDrawingCheckpoint,
    DRAWING_CHECKPOINT_MESSAGES,
    toDrawingCheckpoint
} from '../../../../apps/dropworks/src/drawing/drawing-checkpoint.ts';
import type { DrawingCheckpoint } from '../../../../apps/dropworks/src/drawing/drawing-checkpoint.ts';
import type { DrawingState } from '../../../../apps/dropworks/src/drawing/drawing-model.ts';

const drawing: DrawingState = {
    attempt: 2,
    board: 'pottery',
    result: 'sheltered',
    motion: { props: { shutter: [6.65, 5.35, -1.5, true] }, ink: [[9.4, 6.7, 0.2, true]] },
    sequence: 5,
    frozen: true,
    frozenSequence: 4,
    strokes: [{ strokeId: 'weight', owner: 'artist', style: 'pencil', packed: [0, 900, 1600, 0, 258, 513] }],
    reservations: []
};

/** Room metadata stores the checkpoint as JSON, so the test reads it back through a JSON round trip. */
function toStoredValue(checkpoint: DrawingCheckpoint): ApiJsonValue {
    return JSON.parse(JSON.stringify(checkpoint));
}

describe('Dropworks drawing checkpoint', () => {
    it('restores the saved drawing from compact big-endian coordinates', () => {
        const checkpoint = toStoredValue(toDrawingCheckpoint(drawing));
        expect(checkpoint).toMatchObject({
            board: 'pottery',
            seed: [{ strokeId: 'weight', owner: 'artist', style: 'pencil', coordinates: 'AAADhAZAAAABAgIB' }]
        });
        expect(decodeDrawingCheckpoint(checkpoint).right).toEqual(drawing);
    });

    it('names the corrupt part of a stored checkpoint', () => {
        const checkpoint = toDrawingCheckpoint(drawing);
        const [stroke] = checkpoint.seed;
        const seed = Array.from({ length: 17 }, () => stroke);
        expect(decodeDrawingCheckpoint(null).left).toBe('invalid-checkpoint');
        expect(decodeDrawingCheckpoint({ ...checkpoint, seed }).left).toBe('invalid-checkpoint');
        expect(decodeDrawingCheckpoint({ ...checkpoint, sequence: -1 }).left).toBe('invalid-checkpoint');
        expect(decodeDrawingCheckpoint({ ...checkpoint, motion: { props: {}, ink: [[1, 2]] } }).left)
            .toBe('invalid-checkpoint');
        expect(decodeDrawingCheckpoint({ ...checkpoint, reservations: [{ strokeId: 'b' }] }).left)
            .toBe('invalid-checkpoint');
        expect(decodeDrawingCheckpoint({ ...checkpoint, seed: [{ ...stroke, coordinates: 7 }] }).left)
            .toBe('missing-coordinates');
        expect(decodeDrawingCheckpoint({ ...checkpoint, seed: [{ ...stroke, coordinates: 'AAAD' }] }).left)
            .toBe('invalid-stroke');
        expect(decodeDrawingCheckpoint({ ...checkpoint, seed: [{ ...stroke, coordinates: 'AAADhQ' }] }).left)
            .toBe('invalid-stroke');
        expect(decodeDrawingCheckpoint({ ...checkpoint, seed: [stroke, { ...stroke, style: 'crayon' }] }).left)
            .toBe('invalid-stroke');
    });

    // B9: a checkpoint written by another build can name a board this build does not know.
    it.fails('refuses a checkpoint whose board this build does not know', () => {
        const checkpoint = toStoredValue(toDrawingCheckpoint({ ...drawing, board: 'postcard2-harbor-0' }));
        expect(decodeDrawingCheckpoint(checkpoint).left).toBe('invalid-checkpoint');
    });

    it('keeps the problem text the workshop shows for each corrupt part', () => {
        expect(DRAWING_CHECKPOINT_MESSAGES).toEqual({
            'invalid-checkpoint': 'Invalid workshop checkpoint.',
            'missing-coordinates': 'Missing checkpoint coordinates.',
            'invalid-stroke': 'Invalid checkpoint stroke.'
        });
    });
});
