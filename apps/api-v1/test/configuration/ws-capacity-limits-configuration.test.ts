import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';

import defaultsSource from '../../resources/configuration/defaults-config.json' with { type: 'json' };

import { ApiV1ConfigurationError } from '../../src/configuration/api-v1-configuration-error.ts';
import type { ApiV1Configuration } from '../../src/configuration/api-v1-configuration.ts';
import type { ApiV1ConfigurationSourceValue } from '../../src/configuration/decode-api-v1-configuration-source.ts';
import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import { decodeApiV1WsCapacityLimits } from '../../src/configuration/decode-api-v1-ws-capacity-limits.ts';
import { readApiV1ConfigurationEnvironment } from '../../src/configuration/read-api-v1-configuration-environment.ts';
import { validConfigurationDefaultsSource, validDecodeApiV1ConfigurationInput } from './api-v1-configuration-test-fixture.ts';

test('the shipped defaults name no figure, so a server judges by the ruled defaults', () => {
    assert.deepEqual(defaultsSource.wsCapacityLimits, {});
    assert.deepEqual(
        decodeApiV1Configuration({ ...validDecodeApiV1ConfigurationInput(), defaultsSource }).wsCapacityLimits,
        WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS
    );
});

test('a sparse value overrides the figures it names and keeps every other ruled default', () => {
    const configuration = decodeWithCapacityLimits({
        connection: { refusalNackRate: { perSecond: 5, burst: 5 } },
        sender: { sendRate: { perSecond: 40, burst: 80 }, tracks: 64 }
    });

    assert.deepEqual(configuration.wsCapacityLimits, {
        connection: {
            ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.connection,
            refusalNackRate: { perSecond: 5, burst: 5 }
        },
        sender: {
            ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender,
            sendRate: { perSecond: 40, burst: 80 },
            tracks: 64
        }
    });
});

test('the stream figures decode sparse, each merged over its ruled default, and one above the session\'s stops the server', () => {
    const configuration = decodeWithCapacityLimits({
        sender: { streamSendRate: { perSecond: 4, burst: 8 }, streams: 8 }
    });

    assert.deepEqual(configuration.wsCapacityLimits.sender, {
        ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender,
        streamSendRate: { perSecond: 4, burst: 8 },
        streams: 8
    });
    assert.deepEqual(
        decodeApiV1WsCapacityLimits({ sender: { streamSendBytes: { perSecond: 512 * 1024, burst: 1024 * 1024 } } }).left
            ?.map((issue) => [issue.path, issue.code]),
        [['sender.streamSendBytes', 'stream-above-session']]
    );
});

test('the track rate decodes sparse over its ruled default, and a burst below its rate or with no whole refill stops the server', () => {
    const configuration = decodeWithCapacityLimits({ sender: { trackSendRate: { perSecond: 4, burst: 8 } } });

    assert.deepEqual(configuration.wsCapacityLimits.sender, {
        ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender,
        trackSendRate: { perSecond: 4, burst: 8 }
    });
    assert.deepEqual(toIssues({ sender: { trackSendRate: { perSecond: 4, burst: 2 } } }), [
        ['sender.trackSendRate', 'burst-below-rate']
    ]);
    assert.deepEqual(toIssues({ sender: { trackSendRate: { perSecond: 3, burst: 4 } } }), [
        ['sender.trackSendRate', 'refill-not-whole-milliseconds']
    ]);
});

test('the JSON environment value overrides the configured figures', () => {
    const environment = readApiV1ConfigurationEnvironment({
        RALLAR_WS_CAPACITY_LIMITS_JSON: '{"sender":{"idCharacters":256}}'
    });

    const configuration = decodeApiV1Configuration({
        ...validDecodeApiV1ConfigurationInput(),
        environmentSource: environment.environmentSource
    });

    assert.deepEqual(environment.appliedEnvironmentOverrideNames, ['RALLAR_WS_CAPACITY_LIMITS_JSON']);
    assert.equal(configuration.wsCapacityLimits.sender.idCharacters, 256);
    assert.deepEqual(configuration.wsCapacityLimits.connection, WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.connection);
});

test('an unknown key, a non-number, a half-given rate or a figure the limits refuse stops the server from starting', () => {
    for (
        const value of [
            { sender: { sendRates: { perSecond: 20, burst: 40 } } },
            { connection: { framesInFlight: '400' } },
            { sender: { sendRate: { perSecond: 20 } } },
            { sender: { sendRate: { perSecond: 3, burst: 40 } } },
            { pool: {} },
            []
        ]
    ) {
        const error = captureConfigurationError(() => decodeWithCapacityLimits(value));
        assert.deepEqual(error.issues.map((issue) => [issue.source, issue.path, issue.code]), [
            ['defaults', 'wsCapacityLimits', 'invalid-ws-capacity-limits']
        ], JSON.stringify(value));
    }
});

test('every figure of the ruled defaults, named back at its own value, decodes to the defaults', () => {
    const named: ApiJsonValue = JSON.parse(JSON.stringify(WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS));

    assert.deepEqual(decodeApiV1WsCapacityLimits(named).right, WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS);
    for (const [section, figures] of Object.entries(WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS)) {
        for (const figure of Object.keys(figures)) {
            const one = { [section]: { [figure]: JSON.parse(JSON.stringify(figures[figure])) } };
            assert.deepEqual(decodeApiV1WsCapacityLimits(one).right, WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS, figure);
        }
    }
});

test('the decoder names each issue at its figure, with the limits\' own code for a figure they refuse', () => {
    assert.deepEqual(toIssues({ sender: { sendRates: {} } }), [['sender.sendRates', 'unknown-key']]);
    assert.deepEqual(toIssues({ connection: { framesInFlight: '400' } }), [['connection.framesInFlight', 'invalid-number']]);
    assert.deepEqual(toIssues({ sender: { sendRate: { perSecond: 20 } } }), [['sender.sendRate.burst', 'invalid-rate']]);
    assert.deepEqual(toIssues({ sender: { sendRate: { perSecond: 20, burst: 40, refill: 1 } } }), [
        ['sender.sendRate.refill', 'unknown-key']
    ]);
    assert.deepEqual(toIssues({ sender: { sendRate: { perSecond: 3, burst: 40 } } }), [
        ['sender.sendRate', 'refill-not-whole-milliseconds']
    ]);
    assert.deepEqual(toIssues({ connection: { frameRate: { perSecond: 200, burst: 800 } } }), [
        ['connection.framesInFlight', 'in-flight-below-frame-burst']
    ]);
    assert.deepEqual(toIssues({ pool: {} }), [['pool', 'unknown-key']]);
    assert.deepEqual(toIssues('{}'), [['$', 'invalid-record']]);
});

function decodeWithCapacityLimits(value: ApiV1ConfigurationSourceValue): ApiV1Configuration {
    const configuredDefaults = validConfigurationDefaultsSource();
    configuredDefaults.wsCapacityLimits = value;
    return decodeApiV1Configuration({ ...validDecodeApiV1ConfigurationInput(), defaultsSource: configuredDefaults });
}

function toIssues(value: ApiJsonValue): readonly (readonly [string, string])[] {
    return (decodeApiV1WsCapacityLimits(value).left ?? []).map((issue) => [issue.path, issue.code] as const);
}

function captureConfigurationError(decode: () => ApiV1Configuration): ApiV1ConfigurationError {
    try {
        decode();
    }
    catch (error) {
        if (error instanceof ApiV1ConfigurationError) {
            return error;
        }
        throw error;
    }
    throw new Error('Expected the configuration to be refused');
}
