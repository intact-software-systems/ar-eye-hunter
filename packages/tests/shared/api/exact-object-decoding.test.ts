import { describe, expect, it } from 'vitest';

import {
    decodePlainRecord,
    decodePositiveIntegerLimits,
    getOwnNumber,
    hasExactKeys
} from '@shared/api/exact-object-decoding.ts';

describe('getOwnNumber', () => {
    it('reads an own number along a path', () => {
        expect(getOwnNumber({ a: { b: 3 } }, ['a', 'b'], Number.NaN)).toBe(3);
    });

    it('reads absent for a field missing anywhere on the path or holding undefined', () => {
        expect(getOwnNumber({}, ['a'], 7)).toBe(7);
        expect(getOwnNumber({ a: {} }, ['a', 'b'], 7)).toBe(7);
        expect(getOwnNumber({ a: undefined }, ['a', 'b'], 7)).toBe(7);
    });

    it('reads NaN for a present non-number or a parent that is not a plain object', () => {
        expect(getOwnNumber({ a: '3' }, ['a'], 7)).toBeNaN();
        expect(getOwnNumber({ a: null }, ['a', 'b'], 7)).toBeNaN();
        expect(getOwnNumber({ a: [1] }, ['a', '0'], 7)).toBeNaN();
    });

    it('does not invoke an accessor and reads it as absent', () => {
        const source = {
            get a(): number {
                throw new Error('accessor invoked');
            }
        };
        expect(getOwnNumber(source, ['a'], 5)).toBe(5);
    });
});

describe('hasExactKeys', () => {
    it('is true for the same key set in any order and false for a missing or extra key', () => {
        expect(hasExactKeys({ a: 1, b: 2 }, ['b', 'a'])).toBe(true);
        expect(hasExactKeys({ a: 1 }, ['a', 'b'])).toBe(false);
        expect(hasExactKeys({ a: 1, b: 2, c: 3 }, ['a', 'b'])).toBe(false);
        expect(hasExactKeys({}, [])).toBe(true);
    });
});

describe('decodePlainRecord', () => {
    it('accepts a plain object and refuses null, an array, a scalar and a non-plain prototype', () => {
        expect(decodePlainRecord({ a: 1 }).right).toBeDefined();
        expect(decodePlainRecord(null).left).toBeTypeOf('string');
        expect(decodePlainRecord([]).left).toBeTypeOf('string');
        expect(decodePlainRecord('a').left).toBeTypeOf('string');
        expect(decodePlainRecord(new Date()).left).toBeTypeOf('string');
        expect(decodePlainRecord(Object.create(null)).left).toBeTypeOf('string');
    });
});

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
