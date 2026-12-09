import { describe, expect, it } from 'vitest';

import { decodeAnalyzeWorkerRequest } from '../../../apps/rallar-black-box/src/recipe-console/analyze/analyze-worker-request-boundary.ts';

describe('decodeAnalyzeWorkerRequest refusal stage', () => {
    it.each([
        ['search', 'search'],
        ['window', 'window'],
        ['select', 'selection'],
        ['tune', 'tune'],
        ['start', 'model'],
        ['offer', 'offer'],
        ['dispose', 'offer']
    ])('names the %s request stage as %s', (type, stage) => {
        expect(decodeAnalyzeWorkerRequest({ type, requestId: 'not-a-number' }).left).toEqual({ stage });
    });

    it.each([
        ['null', null],
        ['a string', 'search'],
        ['an array', ['search']],
        ['a record without a type', { requestId: 1 }]
    ])('names the offer stage for %s', (_label, value) => {
        expect(decodeAnalyzeWorkerRequest(value).left).toEqual({ stage: 'offer' });
    });
});

describe('decodeAnalyzeWorkerRequest query and ignored-file checks', () => {
    const search = {
        type: 'search',
        modelGeneration: 1,
        requestId: 1,
        queryGeneration: 1,
        query: { query: 'needle', fromEpochMs: 1 },
        windowSize: 64
    };

    it('accepts a search whose query fields are bounded text and finite numbers', () => {
        expect(decodeAnalyzeWorkerRequest(search).right).toBe(search);
    });

    it.each([
        ['a query that is not a record', 'needle'],
        ['an unknown query field', { query: 'needle', extra: 'x' }],
        ['a numeric text field', { agentId: 7 }],
        ['a text time field', { fromEpochMs: '1' }]
    ])('refuses a search with %s', (_label, query) => {
        expect(decodeAnalyzeWorkerRequest({ ...search, query }).left).toEqual({ stage: 'search' });
    });

    const offer = {
        type: 'offer',
        operationGeneration: 1,
        artifact: {
            source: 'local-files',
            label: 'Files',
            generatedAtEpochMs: 1,
            files: [{ name: 'run.json', bytes: new ArrayBuffer(2) }],
            ignoredFiles: [{ basename: 'notes.txt', sourcePath: 'notes.txt', reason: 'not json' }]
        }
    };

    it('accepts a local-files offer whose ignored files are bounded records', () => {
        expect(decodeAnalyzeWorkerRequest(offer).right).toBe(offer);
    });

    it.each([
        ['ignored files that are not a list', 'notes.txt'],
        ['an ignored file with an extra field', [{ basename: 'a', sourcePath: 'a', reason: 'r', size: 1 }]],
        ['an ignored file without a reason', [{ basename: 'a', sourcePath: 'a' }]]
    ])('refuses an offer with %s', (_label, ignoredFiles) => {
        expect(decodeAnalyzeWorkerRequest({ ...offer, artifact: { ...offer.artifact, ignoredFiles } }).left)
            .toEqual({ stage: 'offer' });
    });

    it.each([
        ['a cycle', () => {
            const query: Record<string, object> = {};
            query.self = query;
            return query;
        }],
        ['a class instance that structured clone carries but the contract does not', () => new Date(0)]
    ])('refuses a search whose query holds %s', (_label, toQuery) => {
        expect(decodeAnalyzeWorkerRequest({ ...search, query: toQuery() }).left).toEqual({ stage: 'search' });
    });
});
