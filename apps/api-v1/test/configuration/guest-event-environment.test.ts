import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import { readApiV1ConfigurationEnvironment } from '../../src/configuration/read-api-v1-configuration-environment.ts';
import { validDecodeApiV1ConfigurationInput } from './api-v1-configuration-test-fixture.ts';

function eventPolicies(raw: string) {
    const { environmentSource } = readApiV1ConfigurationEnvironment({
        RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: raw
    });
    return decodeApiV1Configuration({ ...validDecodeApiV1ConfigurationInput(), environmentSource }).group.guestEventPoliciesByApplication;
}

test('a deployment can opt an application into guest events with bounded courts and capacity', () => {
    const policies = eventPolicies(JSON.stringify({ club: { maximumCourts: 2, maximumCapacity: 6, defaultCapacity: 6 } }));
    assert.deepEqual(Object.keys(policies), ['club']);
    assert.equal(policies.club.maximumCourts, 2);
    assert.equal(policies.club.maximumCapacity, 6);
});

test('invalid guest event settings identify the deployment override to correct', () => {
    assert.throws(() => eventPolicies('{"club":{"maximumCourts":0}}'), /RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON/);
});

test('guest hosting can be restricted to one valid workspace without changing other applications', () => {
    const policies = eventPolicies(JSON.stringify({ club: { workspaceId: 'league' }, pickup: {} }));
    assert.equal(policies.club.workspaceId, 'league');
    assert.equal(policies.pickup.workspaceId, undefined);
    for (const workspaceId of [null, '', 'league/night', 1, ['league']]) {
        assert.throws(() => eventPolicies(JSON.stringify({ club: { workspaceId } })), /RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON/);
    }
});
