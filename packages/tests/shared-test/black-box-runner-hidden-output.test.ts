import { expect, test } from 'vitest';

import { withExtractedOutputs } from '@shared-test/black-box-runner/execution/black-box-output-transform.ts';

const createContext = () => ({ outputs: {}, redactions: [], correlation: { runnerRunId: 'run' }, dependencies: { createUuid: () => 'unused', now: () => 0 } });

test('a step fails when the value it would keep for later steps is hidden', () => {
    const context = createContext();

    const result = withExtractedOutputs(
        { status: 'SUCCESS', actual: { body: { accessToken: '<redacted>', id: 'kept' } }, outputs: { key: 'body.accessToken', id: 'body.id' } },
        context
    );

    expect(result).toMatchObject({
        status: 'FAILURE',
        details: { outputExtractionErrors: [{ output: 'key', path: 'body.accessToken', error: expect.stringContaining('hidden') }] }
    });
    expect(context.outputs).toEqual({});
});

test('a step fails when a text it would make contains a hidden value', () => {
    const context = createContext();

    const result = withExtractedOutputs(
        {
            status: 'SUCCESS',
            actual: { body: { accessToken: '<redacted>' } },
            outputs: { header: { template: 'Bearer {result.actual.body.accessToken}' } }
        },
        context
    );

    expect(result).toMatchObject({
        status: 'FAILURE',
        details: { outputExtractionErrors: [{ output: 'header', error: expect.stringContaining('hidden') }] }
    });
    expect(context.outputs).toEqual({});
});

test('a step keeps an address whose parameter the agent itself has replaced', () => {
    const context = createContext();
    const url = 'wss://api.own.test/api/ws?ticket=<redacted>';

    const result = withExtractedOutputs({ status: 'SUCCESS', actual: { url }, outputs: { url: 'url' } }, context);

    expect(result.status).toBe('SUCCESS');
    expect(context.outputs).toEqual({ url });
});

test('a step keeps a value that is not hidden', () => {
    const context = createContext();

    const result = withExtractedOutputs(
        { status: 'SUCCESS', actual: { body: { accessToken: 'invented' } }, outputs: { key: 'body.accessToken' } },
        context
    );

    expect(result.status).toBe('SUCCESS');
    expect(context.outputs).toEqual({ key: 'invented' });
});
