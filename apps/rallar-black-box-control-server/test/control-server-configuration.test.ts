import { expect, test } from 'bun:test';

import { DEFAULT_SERVER_SHUTDOWN_DEADLINE_MS } from '@shared-server/process/default-server-shutdown-deadline-ms.ts';
import { RALLAR_BLACK_BOX_CONTROL_MAX_FRAME_BYTES } from '@shared-test/rallar-bb-test/control-protocol.ts';

import {
    readBlackBoxControlServerConfiguration,
    validateBlackBoxControlServerConfiguration
} from '../src/configuration/control-server-configuration.ts';

import {
    BUILD,
    PLATFORM_BUILD_ENVIRONMENT_SPELLINGS
} from '../../../packages/tests/shared/api/platform-build-environment-spellings.ts';

function readMaxRequestBytesIssues(value: string | undefined): readonly string[] {
    const configuration = readBlackBoxControlServerConfiguration({
        RALLAR_BLACK_BOX_MAX_REQUEST_BYTES: value
    });
    return validateBlackBoxControlServerConfiguration(configuration);
}

// The agents' control client sends frames up to the shared limit; a lower server limit would close them with 1009.
test('the control server refuses a request limit below the frame limit its agents send to', () => {
    expect(readMaxRequestBytesIssues(String(RALLAR_BLACK_BOX_CONTROL_MAX_FRAME_BYTES - 1))).toEqual([
        `RALLAR_BLACK_BOX_MAX_REQUEST_BYTES must be at least ${RALLAR_BLACK_BOX_CONTROL_MAX_FRAME_BYTES}, the frame limit agents send to; got ${
            RALLAR_BLACK_BOX_CONTROL_MAX_FRAME_BYTES - 1
        }.`
    ]);
    expect(readMaxRequestBytesIssues(undefined)).toEqual([]);
    expect(readMaxRequestBytesIssues(String(RALLAR_BLACK_BOX_CONTROL_MAX_FRAME_BYTES))).toEqual([]);
    expect(readMaxRequestBytesIssues(String(RALLAR_BLACK_BOX_CONTROL_MAX_FRAME_BYTES * 2))).toEqual([]);
});

// A zero sweep interval re-arms its timer at once without end, a busy loop.
test('the control server refuses a zero snapshot flush or deadline sweep interval', () => {
    const issuesFor = (environment: Readonly<Record<string, string>>) =>
        validateBlackBoxControlServerConfiguration(readBlackBoxControlServerConfiguration(environment));

    expect(issuesFor({ RALLAR_BLACK_BOX_SNAPSHOT_FLUSH_INTERVAL_MS: '0', RALLAR_BLACK_BOX_DEADLINE_SWEEP_INTERVAL_MS: '0' })).toEqual([
        'RALLAR_BLACK_BOX_SNAPSHOT_FLUSH_INTERVAL_MS must be at least 1; got 0.',
        'RALLAR_BLACK_BOX_DEADLINE_SWEEP_INTERVAL_MS must be at least 1; got 0.'
    ]);
    expect(issuesFor({ RALLAR_BLACK_BOX_SNAPSHOT_FLUSH_INTERVAL_MS: '1', RALLAR_BLACK_BOX_DEADLINE_SWEEP_INTERVAL_MS: '1' })).toEqual([]);
    expect(issuesFor({})).toEqual([]);
});

test('the control server refuses to require run tokens without the secret that signs them', () => {
    const issuesFor = (environment: Readonly<Record<string, string>>) =>
        validateBlackBoxControlServerConfiguration(readBlackBoxControlServerConfiguration(environment));

    expect(issuesFor({ RALLAR_BLACK_BOX_REQUIRE_RUN_TOKEN: '1' })).toEqual([
        'RALLAR_BLACK_BOX_REQUIRE_RUN_TOKEN needs RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET, which signs the run tokens.'
    ]);
    expect(issuesFor({ RALLAR_BLACK_BOX_REQUIRE_RUN_TOKEN: '1', RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: 'secret' })).toEqual([]);
});

// The automatic sweep keeps the most recently updated runs; unset, it keeps the five a hosted controller deploys with.
test('the control server keeps five runs unless told otherwise, and keeps every run only when told 0', () => {
    const maxRunsFor = (environment: Readonly<Record<string, string>>) => readBlackBoxControlServerConfiguration(environment).retentionMaxRuns;

    expect(maxRunsFor({})).toEqual(5);
    expect(maxRunsFor({ RALLAR_BLACK_BOX_RETENTION_MAX_RUNS: '20' })).toEqual(20);
    expect(maxRunsFor({ RALLAR_BLACK_BOX_RETENTION_MAX_RUNS: '0' })).toEqual(0);
});

test('the control server bounds its graceful stop by the shared deadline unless its unit names one', () => {
    expect([
        readBlackBoxControlServerConfiguration({}).shutdownDeadlineMs,
        readBlackBoxControlServerConfiguration({ RALLAR_SHUTDOWN_DEADLINE_MS: '75000' }).shutdownDeadlineMs
    ]).toEqual([DEFAULT_SERVER_SHUTDOWN_DEADLINE_MS, 75_000]);
});

test('the isolated signaling recorder can absorb the observed burst without expanding ordinary or hardened runs', () => {
    const local = {
        RALLAR_BLACK_BOX_SIGNALING_SCHEDULE: 'synchronized',
        RALLAR_BLACK_BOX_REQUIRE_FRESH_POSTGRES_API: '1',
        RALLAR_BLACK_BOX_STORAGE_DIR: '/tmp/signaling'
    };
    const observedPendingBytes = 167_772_160 + 109_737_277;
    const configuration = readBlackBoxControlServerConfiguration(local);
    expect(configuration.artifactRecorder.maxPendingBytes).toBeGreaterThanOrEqual(observedPendingBytes);
    expect(configuration.artifactRecorder.maxPendingBytes).toBeLessThanOrEqual(512 * 1024 * 1024);

    for (
        const environment of [
            {},
            { ...local, RALLAR_BLACK_BOX_SIGNALING_SCHEDULE: '' },
            { ...local, RALLAR_BLACK_BOX_REQUIRE_FRESH_POSTGRES_API: '0' },
            { ...local, RALLAR_BLACK_BOX_STORAGE_DIR: '' },
            { ...local, RALLAR_PRODUCTION_HARDENING: 'true' }
        ]
    ) {
        expect(readBlackBoxControlServerConfiguration(environment).artifactRecorder.maxPendingBytes).toBe(160 * 1024 * 1024);
    }
});

test('a control server started without a build states none, as local development and tests do', () => {
    const configuration = readBlackBoxControlServerConfiguration({});

    expect(configuration.build.right).toBeNull();
    expect(validateBlackBoxControlServerConfiguration(configuration)).toEqual([]);
});

test.each(PLATFORM_BUILD_ENVIRONMENT_SPELLINGS.filter((spelling) => spelling.refusedName === undefined))(
    'the rollout\'s two build values give the control server its build, for $name',
    ({ environment }) => {
        const configuration = readBlackBoxControlServerConfiguration(environment);

        expect(configuration.build.right).toEqual(BUILD);
        expect(validateBlackBoxControlServerConfiguration(configuration)).toEqual([]);
    }
);

test.each(PLATFORM_BUILD_ENVIRONMENT_SPELLINGS.filter((spelling) => spelling.refusedName !== undefined))(
    'the control server refuses to start with $name',
    ({ environment, refusedName }) => {
        expect(validateBlackBoxControlServerConfiguration(readBlackBoxControlServerConfiguration(environment))).toEqual([
            expect.stringMatching(new RegExp(`^${refusedName}: `))
        ]);
    }
);
