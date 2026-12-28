import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { ApiV1ConfigurationError } from '../../src/configuration/api-v1-configuration-error.ts';
import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import { readApiV1ConfigurationEnvironment } from '../../src/configuration/read-api-v1-configuration-environment.ts';
import { toApiV1ConfigurationStartupSummary } from '../../src/configuration/read-api-v1-configuration.ts';
import { toApiV1PublicConfiguration } from '../../src/configuration/to-api-v1-public-configuration.ts';
import { validConfigurationEnvironment, validDecodeApiV1ConfigurationInput } from '../configuration/api-v1-configuration-test-fixture.ts';

const scopes = [{ applicationId: 'rallar-table', workspaceId: 'default' }];
const secret = 'network-observation-test'.repeat(2);
const direct = { mode: 'direct', secret };
const proxy = { mode: 'trusted-proxy', secret, trustedProxyAddresses: ['192.0.2.1', '2001:db8::42'] };

function decodeWithNearby(raw: string | undefined) {
    const environment = readApiV1ConfigurationEnvironment({ ...validConfigurationEnvironment(), RALLAR_NEARBY_JSON: raw });
    return decodeApiV1Configuration({ ...validDecodeApiV1ConfigurationInput(), ...environment });
}

test('nearby is opt-in and scopes and credentials stay out of public and startup output', () => {
    assert.equal(decodeWithNearby(undefined).nearby, null);
    for (const policy of [direct, proxy]) {
        const config = decodeWithNearby(JSON.stringify({ scopes, policy }));
        assert.deepEqual(config.nearby, { scopes, policy });
        const output = JSON.stringify([toApiV1PublicConfiguration(config.publicApi), toApiV1ConfigurationStartupSummary(config)]);
        assert.ok(!output.includes(secret) && !output.includes('rallar-table'));
    }
});

test('invalid nearby policy, scope and proxy settings fail startup with redacted errors', () => {
    for (
        const raw of [
            secret,
            JSON.stringify({ scopes, policy: direct, typo: secret }),
            JSON.stringify({ scopes: [], policy: direct }),
            JSON.stringify({ scopes: [...scopes, ...scopes], policy: direct }),
            JSON.stringify({ scopes: [{ applicationId: 'table' }], policy: direct }),
            JSON.stringify({ scopes: [{ ...scopes[0], workspaceId: 'a/b' }], policy: direct }),
            ...[
                { ...direct, mode: 'auto' },
                { ...direct, secret: 'too short' },
                { ...direct, trustedProxyAddresses: [] },
                { ...proxy, trustedProxyAddresses: [] },
                { ...proxy, trustedProxyAddresses: ['host.example'] },
                { ...proxy, trustedProxyAddresses: ['192.0.2.1', '::ffff:192.0.2.1'] }
            ].map((policy) => JSON.stringify({ scopes, policy }))
        ]
    ) {
        assert.throws(() => decodeWithNearby(raw), (error) => {
            assert.ok(error instanceof ApiV1ConfigurationError);
            assert.match(error.toSafeString(), /RALLAR_NEARBY_JSON/);
            assert.ok(!JSON.stringify(error).includes(secret));
            return true;
        });
    }
});
