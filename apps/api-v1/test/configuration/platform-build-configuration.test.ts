import { test } from 'bun:test';
import assert from 'node:assert/strict';

import defaultsSource from '../../resources/configuration/defaults-config.json' with { type: 'json' };

import { ApiV1ConfigurationError } from '../../src/configuration/api-v1-configuration-error.ts';
import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import { readApiV1ConfigurationEnvironment } from '../../src/configuration/read-api-v1-configuration-environment.ts';
import { validDecodeApiV1ConfigurationInput } from './api-v1-configuration-test-fixture.ts';

import {
    BUILD,
    PLATFORM_BUILD_ENVIRONMENT_SPELLINGS
} from '../../../../packages/tests/shared/api/platform-build-environment-spellings.ts';

function decodeWithEnvironment(values: Readonly<Record<string, string>>) {
    const environment = readApiV1ConfigurationEnvironment(values);
    return decodeApiV1Configuration({
        ...validDecodeApiV1ConfigurationInput(),
        defaultsSource,
        environmentSource: { ...environment.environmentSource, group: { roomOwnedAppDataBindings: [] } }
    });
}

function readIssueEnvironmentNames(values: Readonly<Record<string, string>>): readonly (string | undefined)[] {
    try {
        decodeWithEnvironment(values);
    }
    catch (error) {
        assert.ok(error instanceof ApiV1ConfigurationError);
        return error.issues.map((issue) => issue.environmentName);
    }
    assert.fail('The configuration decoded');
}

test('a process started without a build states none, as local development and tests do', () => {
    assert.equal(decodeWithEnvironment({}).publicApi.build, null);
});

test.each(PLATFORM_BUILD_ENVIRONMENT_SPELLINGS.filter((spelling) => spelling.refusedName === undefined))(
    'the rollout\'s two build values give the process its build, for $name',
    ({ environment }) => {
        assert.deepEqual(decodeWithEnvironment(environment).publicApi.build, BUILD);
    }
);

test.each(PLATFORM_BUILD_ENVIRONMENT_SPELLINGS.filter((spelling) => spelling.refusedName !== undefined))(
    '$name is a configuration error',
    ({ environment, refusedName }) => {
        assert.deepEqual(readIssueEnvironmentNames(environment), [refusedName]);
    }
);
