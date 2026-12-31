import { test } from 'bun:test';
import assert from 'node:assert/strict';
import defaultsSource from '../../resources/configuration/defaults-config.json' with { type: 'json' };
import { ApiV1ConfigurationError } from '../../src/configuration/api-v1-configuration-error.ts';
import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import { readApiV1ConfigurationEnvironment } from '../../src/configuration/read-api-v1-configuration-environment.ts';
import { validDecodeApiV1ConfigurationInput } from './api-v1-configuration-test-fixture.ts';

test('party invitation lifetime and quotas are explicit bounded configuration', () => {
    const input = { ...validDecodeApiV1ConfigurationInput(), defaultsSource };
    const configuration = decodeApiV1Configuration(input);
    assert.ok('parties' in configuration);
    assert.deepEqual(configuration.parties, {
        testOffers: false,
        maxInvitations: 16,
        invitationLifetimeMs: 600000,
        rateLimit: { windowMs: 60000, requests: 60 }
    });
    const changed = decodeApiV1Configuration({ ...input, environmentSource: { parties: { maxInvitations: 8, invitationLifetimeMs: 120000 } } });
    assert.ok('parties' in changed);
    assert.deepEqual(changed.parties, { testOffers: false, maxInvitations: 8, invitationLifetimeMs: 120000, rateLimit: { windowMs: 60000, requests: 60 } });
});

test('party configuration rejects unbounded invitations and independent mismatched player capacity', () => {
    for (
        const parties of [{ maxInvitations: 0 }, { maxInvitations: 257 }, { invitationLifetimeMs: 999 }, { invitationLifetimeMs: 86400001 }, {
            rateLimit: { requests: 0 }
        }, { maxMembers: 4 }]
    ) {
        assert.throws(
            () => decodeApiV1Configuration({ ...validDecodeApiV1ConfigurationInput(), defaultsSource, environmentSource: { parties } }),
            (error) => error instanceof ApiV1ConfigurationError && error.issues.some((issue) => issue.path.startsWith('parties'))
        );
    }
});

test('party offer opt-in requires the dev profile and strict state reads', () => {
    const decode = (profileName: string, strict: string) => {
        const { environmentSource } = readApiV1ConfigurationEnvironment({ RALLAR_TEST_PARTY_OFFERS: 'true', RALLAR_STATE_STRICT_READ_AUTH: strict });
        return decodeApiV1Configuration({ ...validDecodeApiV1ConfigurationInput(), profileName, environmentSource });
    };
    assert.equal(decode('dev', 'true').parties.testOffers, true);
    assert.throws(() => decode('dev', 'false'), /parties.testOffers/);
    for (const profile of ['prod', 'prod-in-memory', 'prod-hardened']) {
        assert.throws(() => decode(profile, 'true'), /parties.testOffers/);
    }
});
