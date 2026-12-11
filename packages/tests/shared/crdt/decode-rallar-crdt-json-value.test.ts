import { describe, expect, it } from 'vitest';

import {
    decodeRallarCrdtJsonContract,
    decodeRallarCrdtJsonValue,
    decodeRallarCrdtOperation,
    type RallarCrdtValidationIssue
} from '@shared/crdt/mod.ts';

class Point {
    public readonly x = 1;
}

describe('decodeRallarCrdtJsonValue', () => {
    it.each([
        ['null', null],
        ['false', false],
        ['zero', 0],
        ['the empty string', ''],
        ['a negative fraction', -1.25],
        ['an empty array', []],
        ['an empty object', {}],
        ['a nested document', { title: 'Plan', items: [{ done: true, tags: ['a'] }], meta: { count: 2 } }]
    ])('decodes %s as the same value', (_name, value) => {
        const decoded = decodeRallarCrdtJsonValue(value);

        expect(decoded.left).toBeUndefined();
        expect(decoded.right).toBe(value);
    });

    it('decodes an object without a prototype', () => {
        const value = Object.assign(Object.create(null), { key: 'value' });

        expect(decodeRallarCrdtJsonValue(value).right).toBe(value);
    });

    it('decodes a value that shares one object in two places, which is not a cycle', () => {
        const shared = { id: 'shared' };
        const value = { first: shared, second: [shared] };

        expect(decodeRallarCrdtJsonValue(value).right).toBe(value);
    });

    it.each([
        ['NaN', Number.NaN],
        ['Infinity', Number.POSITIVE_INFINITY],
        ['-Infinity', Number.NEGATIVE_INFINITY]
    ])('refuses %s as a non-finite number', (_name, value) => {
        expect(issuesOf(value)).toEqual([{
            path: '$',
            code: 'non-finite-number',
            message: 'CRDT JSON values must not contain non-finite numbers.'
        }]);
    });

    it.each([
        ['undefined', undefined, 'undefined'],
        ['a function', () => 1, 'function'],
        ['a symbol', Symbol('crdt'), 'symbol'],
        ['a bigint', 1n, 'bigint']
    ])('refuses %s as an unsupported value', (_name, value, typeName) => {
        expect(issuesOf(value)).toEqual([{
            path: '$',
            code: 'unsupported-json-value',
            message: `CRDT JSON values must not contain ${typeName}.`
        }]);
    });

    it.each([
        ['a Date', new Date(0)],
        ['a Map', new Map([['key', 'value']])],
        ['a class instance', new Point()]
    ])('refuses %s as an unsupported object', (_name, value) => {
        expect(issuesOf(value)).toEqual([{
            path: '$',
            code: 'unsupported-json-object',
            message: 'CRDT JSON values must use plain objects, arrays, and primitives.'
        }]);
    });

    it('refuses an object property that is undefined', () => {
        expect(issuesOf({ kept: 1, missing: undefined })).toEqual([{
            path: '$.missing',
            code: 'undefined-json-value',
            message: 'CRDT JSON object properties must not be undefined.'
        }]);
    });

    it('refuses an array entry that is undefined', () => {
        expect(issuesOf([1, undefined])).toEqual([{
            path: '$[1]',
            code: 'unsupported-json-value',
            message: 'CRDT JSON values must not contain undefined.'
        }]);
    });

    it('refuses an object that contains itself', () => {
        const value: Record<string, object> = {};
        value.self = value;

        expect(issuesOf(value)).toEqual([{
            path: '$.self',
            code: 'cyclic-json-value',
            message: 'CRDT JSON values must not contain cycles.'
        }]);
    });

    it('refuses an array that contains itself', () => {
        const value: object[] = [];
        value.push({ back: value });

        expect(issuesOf(value).map((issue) => [issue.path, issue.code])).toEqual([
            ['$[0].back', 'cyclic-json-value']
        ]);
    });

    it('returns every issue, in document order, under the path the caller names', () => {
        const decoded = decodeRallarCrdtJsonValue(
            { a: Number.NaN, b: [new Date(0), { c: undefined }], d: () => 1 },
            '$.payload.value'
        );

        expect(decoded.right).toBeUndefined();
        expect(decoded.left?.map((issue) => [issue.path, issue.code])).toEqual([
            ['$.payload.value.a', 'non-finite-number'],
            ['$.payload.value.b[0]', 'unsupported-json-object'],
            ['$.payload.value.b[1].c', 'undefined-json-value'],
            ['$.payload.value.d', 'unsupported-json-value']
        ]);
    });
});

describe('decodeRallarCrdtJsonContract', () => {
    it('reads an undefined contract property as absent', () => {
        const contract = { replicaId: 'replica-a', actorId: undefined, document: { workspaceId: undefined } };

        expect(decodeRallarCrdtJsonContract(contract).right).toBe(contract);
    });

    it('refuses an undefined property inside a value, as JSON would drop it', () => {
        const decoded = decodeRallarCrdtJsonContract({
            actorId: undefined,
            operations: [{ kind: 'register.set', value: { kept: 1, missing: undefined } }]
        });

        expect(decoded.left).toEqual([{
            path: '$.operations[0].value.missing',
            code: 'undefined-json-value',
            message: 'CRDT JSON object properties must not be undefined.'
        }]);
    });

    it('refuses what a value refuses everywhere else in the contract', () => {
        const decoded = decodeRallarCrdtJsonContract({ metadata: { at: new Date(0), clock: Number.NaN } }, '$.at');

        expect(decoded.left?.map((issue) => [issue.path, issue.code])).toEqual([
            ['$.at.metadata.at', 'unsupported-json-object'],
            ['$.at.metadata.clock', 'non-finite-number']
        ]);
    });
});

describe('a value that a CRDT operation requires', () => {
    it('is refused when it is missing', () => {
        const decoded = decodeRallarCrdtOperation({ kind: 'register.set', path: ['title'], policy: 'lww' });

        expect(decoded.left).toEqual([{
            path: '$.value',
            code: 'unsupported-json-value',
            message: 'CRDT JSON values must not contain undefined.'
        }]);
    });
});

function issuesOf(value: Parameters<typeof decodeRallarCrdtJsonValue>[0]): readonly RallarCrdtValidationIssue[] {
    const decoded = decodeRallarCrdtJsonValue(value);
    expect(decoded.right).toBeUndefined();
    return decoded.left ?? [];
}
