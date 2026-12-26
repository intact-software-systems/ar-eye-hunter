import { test } from 'bun:test';
import { Hono } from 'hono';
import assert from 'node:assert/strict';

import { requireRecord } from '@shared/api/exact-object-decoding.ts';

import { installApiDocumentationRoutes } from '../../src/routes/swagger-routes.ts';

test('published matchmaking API describes exact commands and all private recovery states', async () => {
    const app = installApiDocumentationRoutes(new Hono());
    const response = await app.request('/api/openapi.json');
    assert.equal(response.status, 200);
    const document = requireRecord(await response.json(), 'OpenAPI');
    const paths = requireRecord(document.paths, 'paths');
    const base = '/api/matchmaking/apps/{applicationId}/workspaces/{workspaceId}';
    assert.ok(requireRecord(paths[base], 'matchmaking read').get);
    const mutation = requireRecord(requireRecord(paths[`${base}/requests/{requestId}`], 'matchmaking mutation').post, 'mutation');
    assert.deepEqual(mutation.security, [{ bearerAuth: [], clientIdHeader: [] }]);
    const schemas = requireRecord(requireRecord(document.components, 'components').schemas, 'schemas');
    const request = requireRecord(schemas.MatchmakingRequest, 'request schema');
    assert.ok(Array.isArray(request.oneOf));
    assert.equal(request.oneOf.length, 2);
    const individual = requireRecord(request.oneOf[0], 'individual request');
    const party = requireRecord(request.oneOf[1], 'party request');
    assert.equal(individual.additionalProperties, false);
    assert.deepEqual(individual.required, ['action', 'searchId']);
    assert.deepEqual(requireRecord(requireRecord(individual.properties, 'individual properties').action, 'action').enum, ['start', 'confirm', 'cancel']);
    assert.equal(party.additionalProperties, false);
    assert.deepEqual(party.required, ['action', 'searchId', 'partyId', 'rosterRevision']);
    const properties = requireRecord(party.properties, 'party properties');
    assert.equal(requireRecord(properties.action, 'party action').const, 'start-party');
    assert.equal(requireRecord(properties.opponents, 'whole opponents').const, true);
    assert.equal(requireRecord(properties.rosterRevision, 'roster revision').minimum, 0);
    const snapshot = requireRecord(schemas.MatchmakingSnapshot, 'snapshot schema');
    assert.deepEqual(snapshot.required, ['scope', 'principalId', 'observedAtEpochMs', 'state']);
    const state = requireRecord(schemas.MatchmakingState, 'state schema');
    assert.ok(Array.isArray(state.oneOf));
    assert.equal(state.oneOf.length, 5);
    const gathering = base + '/gatherings/{groupId}';
    assert.ok(requireRecord(paths[gathering], 'gathering search').get);
    assert.ok(requireRecord(paths[gathering + '/requests/{requestId}'], 'gathering command').post);
    const eventMatch = requireRecord(schemas.EventMatchRequest, 'event match request');
    assert.ok(Array.isArray(eventMatch.oneOf));
    assert.deepEqual(
        eventMatch.oneOf.map((value) => {
            const request = requireRecord(value, 'guest request');
            assert.equal(request.additionalProperties, false);
            return requireRecord(requireRecord(request.properties, 'properties').action, 'action').const;
        }),
        ['start-event', 'cancel']
    );
    const view = requireRecord(schemas.EventMatchSnapshot, 'gathering proposal');
    assert.equal(view.additionalProperties, false);
    assert.deepEqual(view.required, [
        'source',
        'rosterRevision',
        'size',
        'status',
        'searchId',
        'activity',
        'opponentSize',
        'host',
        'observedAtEpochMs',
        'expiresAtEpochMs'
    ]);
});
