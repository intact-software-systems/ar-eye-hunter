import { test } from 'bun:test';
import assert from 'node:assert/strict';

import defaultsSource from '../../resources/configuration/defaults-config.json' with { type: 'json' };

import { ApiV1ConfigurationError } from '../../src/configuration/api-v1-configuration-error.ts';
import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import { readApiV1ConfigurationEnvironment } from '../../src/configuration/read-api-v1-configuration-environment.ts';
import { validDecodeApiV1ConfigurationInput } from './api-v1-configuration-test-fixture.ts';

const COMMIT_ID = 'b1d5e0c4a7f2963e8d0b1c2a3f4e5d6c7b8a9f01';

function decodeWithEnvironment(values: Record<string, string>) {
    const environment = readApiV1ConfigurationEnvironment(values);
    return decodeApiV1Configuration({
        ...validDecodeApiV1ConfigurationInput(),
        defaultsSource,
        environmentSource: { ...environment.environmentSource, group: { roomOwnedAppDataBindings: [] } }
    });
}

function readIssuePaths(values: Record<string, string>): readonly string[] {
    try {
        decodeWithEnvironment(values);
    }
    catch (error) {
        assert.ok(error instanceof ApiV1ConfigurationError);
        return error.issues.map((issue) => `${issue.path} ${issue.environmentName}`);
    }
    assert.fail('The configuration decoded');
}

test('a process started without a build states none, as local development and tests do', () => {
    assert.equal(decodeWithEnvironment({}).publicApi.build, null);
});

test('the rollout\'s two build values give the process its build', () => {
    const configuration = decodeWithEnvironment({
        RALLAR_BUILD_ID: COMMIT_ID,
        RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '1799999000000'
    });

    assert.deepEqual(configuration.publicApi.build, { id: COMMIT_ID, committedAtEpochMs: 1_799_999_000_000 });
});

test('a build states both its commit and its commit time, or neither', () => {
    assert.deepEqual(readIssuePaths({ RALLAR_BUILD_ID: COMMIT_ID }), [
        'publicApi.build.committedAtEpochMs RALLAR_BUILD_COMMITTED_AT_EPOCH_MS'
    ]);
    assert.deepEqual(readIssuePaths({ RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '1799999000000' }), [
        'publicApi.build.id RALLAR_BUILD_ID'
    ]);
});

test.each([
    ['an abbreviated commit id', { RALLAR_BUILD_ID: COMMIT_ID.slice(0, 12) }, 'publicApi.build.id RALLAR_BUILD_ID'],
    ['an upper-case commit id', { RALLAR_BUILD_ID: COMMIT_ID.toUpperCase() }, 'publicApi.build.id RALLAR_BUILD_ID'],
    [
        'a fractional commit time',
        { RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '1.5' },
        'publicApi.build.committedAtEpochMs RALLAR_BUILD_COMMITTED_AT_EPOCH_MS'
    ],
    [
        'a negative commit time',
        { RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '-1' },
        'publicApi.build.committedAtEpochMs RALLAR_BUILD_COMMITTED_AT_EPOCH_MS'
    ]
])('%s is a configuration error', (_name, override, issuePath) => {
    assert.deepEqual(
        readIssuePaths({ RALLAR_BUILD_ID: COMMIT_ID, RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '1799999000000', ...override }),
        [issuePath]
    );
});
