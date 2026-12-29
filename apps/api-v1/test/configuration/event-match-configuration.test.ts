import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import { readApiV1ConfigurationEnvironment } from '../../src/configuration/read-api-v1-configuration-environment.ts';
import { validDecodeApiV1ConfigurationInput } from './api-v1-configuration-test-fixture.ts';

const policy = {
    players: 2,
    searchTimeoutMs: 120000,
    confirmationTimeoutMs: 60000,
    maxSearching: 16,
    eventFormats: [{ activity: 'rotation', capacity: 6, courtCapacities: [2, 2] }]
};
const deployment = {
    RALLAR_STATE_STRICT_READ_AUTH: 'true',
    RALLAR_MATCHMAKING_POLICIES_BY_APPLICATION_JSON: JSON.stringify({ game: policy }),
    RALLAR_EVENT_INVITATION_SCOPES_JSON: JSON.stringify([{ applicationId: 'game', workspaceId: 'west' }]),
    RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify({ game: {} }),
    RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify({ game: { workspaceId: 'west', maximumCapacity: 6, defaultCapacity: 6, maximumCourts: 2 } })
};

function decode(overrides: Partial<typeof deployment>) {
    const { environmentSource } = readApiV1ConfigurationEnvironment({ ...deployment, ...overrides });
    return decodeApiV1Configuration({ ...validDecodeApiV1ConfigurationInput(), environmentSource });
}

test('a deployment may enable guest matching only in an invitation workspace that can host its formats', () => {
    assert.deepEqual(decode({}).matchmaking.policiesByApplication, { game: policy });
    assert.deepEqual(
        decode({
            RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify({ game: { workspaceId: 'west' } })
        }).matchmaking.policiesByApplication,
        { game: policy }
    );
    assert.throws(() => decode({ RALLAR_MATCHMAKING_POLICIES_BY_APPLICATION_JSON: 'invalid' }), /RALLAR_MATCHMAKING_POLICIES_BY_APPLICATION_JSON/);
    assert.throws(() => decode({ RALLAR_STATE_STRICT_READ_AUTH: 'false' }), /strictReadAuthorization/);
    for (
        const overrides of [
            { RALLAR_EVENT_INVITATION_SCOPES_JSON: '[]' },
            { RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: '{}' },
            { RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: '{}' },
            { RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify({ game: { workspaceId: 'east' } }) },
            { RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify({ game: { workspaceId: 'east' } }) },
            { RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify({ game: { maximumCourts: 1 } }) },
            { RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify({ game: { maximumCapacity: 5, defaultCapacity: 5 } }) }
        ]
    ) {
        assert.throws(() => decode(overrides), /matchmaking.policiesByApplication/);
    }
});
