import {
    describe,
    expect,
    it
} from 'vitest';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { decodeDrawingEvent } from '../../../../apps/dropworks/src/drawing/drawing-event.ts';

const finish = { kind: 'finish', attempt: 1, strokeId: 'a', style: 'chalk', packed: [0, 900, 1600, 0] };
const result = {
    kind: 'result',
    attempt: 1,
    frozenSequence: 4,
    result: 'sheltered',
    motion: { props: { vase: [10.55, 2.55, 0, true] }, ink: [[9.2, 6.7, 0.1, false]] }
};

describe('Dropworks drawing event decoding', () => {
    it('accepts ink on the board and rejects ink outside it or fields the event kind does not define', () => {
        expect(decodeDrawingEvent(finish).right).toEqual(finish);
        expect(decodeDrawingEvent({ ...finish, packed: [0, 901] }).left).toBe('malformed-event');
        expect(decodeDrawingEvent({ ...finish, packed: [1601, 0] }).left).toBe('malformed-event');
        expect(decodeDrawingEvent({ ...finish, packed: [0] }).left).toBe('malformed-event');
        expect(decodeDrawingEvent({ ...finish, packed: [0.5, 1] }).left).toBe('malformed-event');
        expect(decodeDrawingEvent({ ...finish, style: 'crayon' }).left).toBe('malformed-event');
        expect(decodeDrawingEvent({ ...finish, owner: 'someone-else' }).left).toBe('malformed-event');
        expect(decodeDrawingEvent({ ...finish, strokeId: '' }).left).toBe('malformed-event');
        expect(decodeDrawingEvent({ ...finish, kind: 'erase' }).left).toBe('malformed-event');
        expect(decodeDrawingEvent([finish]).left).toBe('malformed-event');
    });

    it('accepts a result whose motion holds a finite pose for every body', () => {
        expect(decodeDrawingEvent(result).right).toEqual(result);
        const pose = [9.2, 6.7, 0.1, true];
        const withInk = (ink: readonly ApiJsonValue[]) => ({ ...result, motion: { props: {}, ink } });
        expect(decodeDrawingEvent(withInk([pose])).right?.kind).toBe('result');
        expect(decodeDrawingEvent(withInk([[9.2, 6.7, 0.1]])).left).toBe('malformed-event');
        expect(decodeDrawingEvent(withInk([[9.2, 6.7, 0.1, 'yes']])).left).toBe('malformed-event');
        expect(decodeDrawingEvent(withInk([[9.2, '6.7', 0.1, true]])).left).toBe('malformed-event');
        expect(decodeDrawingEvent(withInk([[9.2, Number.POSITIVE_INFINITY, 0.1, true]])).left).toBe('malformed-event');
        expect(decodeDrawingEvent({ ...result, motion: { props: { vase: [1, 2, 3] }, ink: [] } }).left)
            .toBe('malformed-event');
        expect(decodeDrawingEvent({ ...result, motion: { props: [], ink: [] } }).left).toBe('malformed-event');
        expect(decodeDrawingEvent({ ...result, motion: null }).left).toBe('malformed-event');
        expect(decodeDrawingEvent({ ...result, frozenSequence: -1 }).left).toBe('malformed-event');
    });
});
