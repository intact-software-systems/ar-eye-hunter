import {
    describe,
    expect,
    it
} from 'vitest';

import { decodeDrawingContribution } from '../../../../apps/dropworks/src/drawing/drawing-event.ts';
import { MAX_STROKE_POINTS } from '../../../../apps/dropworks/src/drawing/ink.ts';

const finish = { kind: 'finish', attempt: 1, strokeId: 'a', style: 'chalk', packed: [0, 900, 1600, 0] };
const undo = { kind: 'undo', attempt: 1, strokeId: 'a' };

describe('Dropworks drawing contribution decoding', () => {
    it('accepts ink on the board and rejects ink outside it or fields the event kind does not define', () => {
        expect(decodeDrawingContribution(finish).right).toEqual(finish);
        expect(decodeDrawingContribution({ ...finish, packed: [0, 901] }).left).toBe('malformed-event');
        expect(decodeDrawingContribution({ ...finish, packed: [1601, 0] }).left).toBe('malformed-event');
        expect(decodeDrawingContribution({ ...finish, packed: [0] }).left).toBe('malformed-event');
        expect(decodeDrawingContribution({ ...finish, packed: [0.5, 1] }).left).toBe('malformed-event');
        const oversized = Array.from({ length: MAX_STROKE_POINTS * 2 + 2 }, () => 100);
        expect(decodeDrawingContribution({ ...finish, packed: oversized }).left).toBe('malformed-event');
        expect(decodeDrawingContribution({ ...finish, style: 'crayon' }).left).toBe('malformed-event');
        expect(decodeDrawingContribution({ ...finish, owner: 'someone-else' }).left).toBe('malformed-event');
        expect(decodeDrawingContribution({ ...finish, strokeId: '' }).left).toBe('malformed-event');
        expect(decodeDrawingContribution([finish]).left).toBe('malformed-event');
    });

    it('accepts only a finish or an undo, the edits a player contributes', () => {
        expect(decodeDrawingContribution(undo).right).toEqual(undo);
        expect(decodeDrawingContribution({ ...undo, style: 'chalk' }).left).toBe('malformed-event');
        expect(decodeDrawingContribution({ ...undo, kind: 'release' }).left).toBe('malformed-event');
        expect(decodeDrawingContribution({ ...finish, kind: 'erase' }).left).toBe('malformed-event');
    });
});
