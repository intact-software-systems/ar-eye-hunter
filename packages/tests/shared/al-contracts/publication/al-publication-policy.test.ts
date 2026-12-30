import { describe, expect, it } from 'vitest';

import {
    AL_PUBLICATION_POLICY_LIMITS,
    decodeALPublicationPolicy,
    validateALPublicationPolicy
} from '@shared/al-contracts/publication/al-publication-policy.ts';

const VALID = { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } };

function toDecodedPaths(value: object): readonly string[] | undefined {
    return decodeALPublicationPolicy(value).left?.map((issue) => issue.path);
}

describe('validateALPublicationPolicy (D466)', () => {
    it('accepts a policy whose four fields are positive safe integers within the limits', () => {
        expect(validateALPublicationPolicy(VALID)).toEqual([]);
    });

    it('accepts every field at its limit', () => {
        expect(validateALPublicationPolicy({
            cadenceMs: AL_PUBLICATION_POLICY_LIMITS.maxCadenceMs,
            retainNewest: AL_PUBLICATION_POLICY_LIMITS.maxRetainNewest,
            drain: {
                messages: AL_PUBLICATION_POLICY_LIMITS.maxDrainMessages,
                bytes: AL_PUBLICATION_POLICY_LIMITS.maxDrainBytes
            }
        }))
            .toEqual([]);
    });

    it('refuses a drain budget one byte below the smallest it takes', () => {
        expect(toDecodedPaths({ ...VALID, drain: { messages: 8, bytes: AL_PUBLICATION_POLICY_LIMITS.minDrainBytes - 1 } }))
            .toEqual(['$.publication.drain.bytes']);
        expect(toDecodedPaths({ ...VALID, drain: { messages: 8, bytes: AL_PUBLICATION_POLICY_LIMITS.minDrainBytes } }))
            .toBeUndefined();
    });

    it('names the limits the contract fixes', () => {
        expect(AL_PUBLICATION_POLICY_LIMITS).toEqual({
            maxCadenceMs: 60_000,
            maxRetainNewest: 64,
            maxDrainMessages: 64,
            minDrainBytes: 512,
            maxDrainBytes: 4 * 1024 * 1024
        });
    });

    it('accepts a slowest cadence from the cadence up to the limit, and none', () => {
        expect(toDecodedPaths({ ...VALID, slowestCadenceMs: 100 })).toBeUndefined();
        expect(toDecodedPaths({ ...VALID, slowestCadenceMs: AL_PUBLICATION_POLICY_LIMITS.maxCadenceMs })).toBeUndefined();
    });

    it.each([99, AL_PUBLICATION_POLICY_LIMITS.maxCadenceMs + 1, 0.5, '800', null])(
        'refuses the slowest cadence %j beside a cadence of 100 ms',
        (slowestCadenceMs) => {
            expect(decodeALPublicationPolicy({ ...VALID, slowestCadenceMs }).left?.map(({ path, code }) => [path, code]))
                .toEqual([['$.publication.slowestCadenceMs', 'invalid-slowest-cadence-ms']]);
        }
    );

    it('returns every range issue with its field code', () => {
        const issues = validateALPublicationPolicy({ cadenceMs: 0, retainNewest: 65, drain: { messages: 0, bytes: 0.5 } });

        expect(issues.map((issue) => [issue.path, issue.code])).toEqual([
            ['$.publication.cadenceMs', 'invalid-cadence-ms'],
            ['$.publication.retainNewest', 'invalid-retain-newest'],
            ['$.publication.drain.messages', 'invalid-drain-messages'],
            ['$.publication.drain.bytes', 'invalid-drain-bytes']
        ]);
    });
});

describe('decodeALPublicationPolicy (D466)', () => {
    it('returns the policy with exactly its four fields copied', () => {
        const decoded = decodeALPublicationPolicy({ ...VALID, extra: 'ignored', drain: { ...VALID.drain, extra: 1 } });

        expect(decoded.left).toBeUndefined();
        expect(decoded.right).toEqual(VALID);
        expect(Object.keys(decoded.right ?? {})).toEqual(['cadenceMs', 'retainNewest', 'drain']);
        expect(Object.keys(decoded.right?.drain ?? {})).toEqual(['messages', 'bytes']);
    });

    it('keeps a stated slowest cadence', () => {
        expect(decodeALPublicationPolicy({ ...VALID, slowestCadenceMs: 800 }).right).toEqual({
            ...VALID,
            slowestCadenceMs: 800
        });
    });

    it.each([null, undefined, 'policy', 7, []])('refuses %j as a non-object at $.publication', (value) => {
        expect(decodeALPublicationPolicy(value).left).toEqual([
            { path: '$.publication', code: 'invalid-publication', message: expect.any(String) }
        ]);
    });

    it('returns all four field issues for an empty object', () => {
        const issues = decodeALPublicationPolicy({}).left;

        expect(issues?.map((issue) => [issue.path, issue.code])).toEqual([
            ['$.publication.cadenceMs', 'invalid-cadence-ms'],
            ['$.publication.retainNewest', 'invalid-retain-newest'],
            ['$.publication.drain.messages', 'invalid-drain-messages'],
            ['$.publication.drain.bytes', 'invalid-drain-bytes']
        ]);
    });

    it.each([undefined, 5, [], null])('refuses a drain of %j at both drain paths', (drain) => {
        expect(toDecodedPaths({ cadenceMs: 100, retainNewest: 1, drain })).toEqual([
            '$.publication.drain.messages',
            '$.publication.drain.bytes'
        ]);
    });

    it.each([
        ['cadenceMs: 0', { ...VALID, cadenceMs: 0 }, '$.publication.cadenceMs'],
        ['cadenceMs: -1', { ...VALID, cadenceMs: -1 }, '$.publication.cadenceMs'],
        ['cadenceMs above the limit', { ...VALID, cadenceMs: 60_001 }, '$.publication.cadenceMs'],
        ['retainNewest: 1.5', { ...VALID, retainNewest: 1.5 }, '$.publication.retainNewest'],
        ['retainNewest above the limit', { ...VALID, retainNewest: 65 }, '$.publication.retainNewest'],
        ['retainNewest: NaN', { ...VALID, retainNewest: Number.NaN }, '$.publication.retainNewest'],
        [
            'drain.messages above the limit',
            { ...VALID, drain: { messages: 65, bytes: 65_536 } },
            '$.publication.drain.messages'
        ],
        [
            'drain.bytes of 4 MiB + 1',
            { ...VALID, drain: { messages: 8, bytes: 4 * 1024 * 1024 + 1 } },
            '$.publication.drain.bytes'
        ],
        ['a string cadence', { ...VALID, cadenceMs: '100' }, '$.publication.cadenceMs'],
        [
            'an unsafe integer',
            { ...VALID, drain: { messages: 8, bytes: Number.MAX_SAFE_INTEGER + 1 } },
            '$.publication.drain.bytes'
        ]
    ])('refuses %s with one issue at its own path', (_name, value, path) => {
        expect(toDecodedPaths(value)).toEqual([path]);
    });
});
