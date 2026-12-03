import { describe, expect, it } from 'vitest';

import { decodePositiveIntegerLimits } from '@shared/api/decode-positive-integer-limits.ts';

describe('decodePositiveIntegerLimits', () => {
    const decoding = {
        fields: {
            count: { code: 'invalid-count', absent: Number.NaN },
            ageMs: { code: 'invalid-age-ms', absent: 60 }
        },
        notAnObject: { code: 'invalid-limits', message: 'Expected a limits object.' },
        unknownFieldMessage: 'Expected only count and ageMs.'
    } as const;

    it('decodes every field, reading a left-out field that has a default as that default', () => {
        expect(decodePositiveIntegerLimits({ count: 2 }, '$.l', decoding).right).toEqual({ count: 2, ageMs: 60 });
        expect(decodePositiveIntegerLimits({ count: 2, ageMs: 5 }, '$.l', decoding).right).toEqual({ count: 2, ageMs: 5 });
    });

    it('names each field issue in table order under the path, then each unknown field', () => {
        const issues = decodePositiveIntegerLimits({ extra: 1, ageMs: 0 }, '$.l', decoding).left ?? [];
        expect(issues).toEqual([
            { path: '$.l.count', code: 'invalid-count', message: 'Expected a positive safe integer.' },
            { path: '$.l.ageMs', code: 'invalid-age-ms', message: 'Expected a positive safe integer.' },
            { path: '$.l.extra', code: 'unknown-field', message: 'Expected only count and ageMs.' }
        ]);
    });

    it('refuses a value that is not an object with the table\'s one issue', () => {
        for (const value of ['small', null, []]) {
            expect(decodePositiveIntegerLimits(value, '$.l', decoding).left).toEqual([
                { path: '$.l', code: 'invalid-limits', message: 'Expected a limits object.' }
            ]);
        }
    });
});
