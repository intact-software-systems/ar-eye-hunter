import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { load } from 'js-yaml';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

import { MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS, type PlatformBuild, type ServerTimeResponse } from '@shared/api/api-config.ts';
import { requireRecord } from '@shared/api/exact-object-decoding.ts';
import { toApiV1PublicConfiguration } from '../../../../apps/api-v1/src/configuration/to-api-v1-public-configuration.ts';
import { createConfigRouteTestApp } from '../../../../apps/api-v1/test/routes/config-route-test-runtime.ts';
import { NO_DECLARATIONS } from '../../shared/api/ws-topic-policy/ws-topic-policy-messages.ts';

const document = requireRecord(load(readFileSync('apps/api-v1/resources/api-v1-openapi.yaml', 'utf8')), 'OpenAPI');
const components = requireRecord(document.components, 'components');
const schemas = requireRecord(components.schemas, 'schemas');

it('publishes structurally valid JSON Schema constraints for every API component', () => {
    const validator = addFormats(new Ajv({ allErrors: true, strict: false, formats: { int64: true } }));
    const valid = validator.validateSchema({ definitions: schemas });
    expect(validator.errors).toBeNull();
    expect(valid).toBe(true);
});

it('accepts pending room admission and rejects an active membership without a joined stamp', () => {
    const validate = addFormats(new Ajv({ allErrors: true, strict: false, formats: { int64: true } })).compile({
        $ref: '#/components/schemas/GroupMember',
        components
    });
    const pending = {
        applicationId: 'app',
        workspaceId: 'default',
        groupId: 'room',
        principalId: 'alice',
        role: 'member',
        status: 'pending',
        joined: null,
        left: null,
        removed: null,
        banned: null,
        updated: { atEpochMs: 1000, actor: { kind: 'service', serviceId: 'api' }, reason: null, traceId: null, requestId: null },
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null
    };
    expect(validate(pending), JSON.stringify(validate.errors)).toBe(true);
    expect(validate({ ...pending, status: 'active' })).toBe(false);
    const active = { ...pending, status: 'active', joined: pending.updated };
    expect(validate(active)).toBe(true);
    const guestLease = { admittedAtEpochMs: 1, expiresAtEpochMs: 14_400_001 };
    expect(validate({ ...active, role: 'member', guestLease })).toBe(true);
    expect(validate({ ...active, role: 'owner' })).toBe(true);
    expect(validate({ ...active, role: 'owner', guestLease })).toBe(false);
    const manager = { ...guestLease, temporaryManager: true };
    expect(validate({ ...active, role: 'owner', guestLease: manager })).toBe(true);
    expect(validate({ ...active, role: 'member', guestLease: manager })).toBe(false);
    expect(validate({ ...active, role: 'admin', guestLease })).toBe(false);
});

it('accepts explicit null failure details while rejecting invalid non-null values', () => {
    const validate = addFormats(new Ajv({ allErrors: true, strict: false, formats: { int64: true } })).compile({
        $ref: '#/components/schemas/ApiMutationFailure',
        components
    });
    const failure = {
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code: 'refused',
        status: 403,
        message: 'Refused',
        issues: null,
        denial: null,
        retry: null
    };
    expect(validate(failure), JSON.stringify(validate.errors)).toBe(true);
    expect(validate({ ...failure, issues: 'invalid' })).toBe(false);
    expect(validate({ ...failure, retry: 1 })).toBe(false);
});

it('requires the replaced-layout overlap on the body api-v1 serves at /api/config', () => {
    const validate = addFormats(new Ajv({ allErrors: true, strict: false, formats: { int64: true } })).compile({
        $ref: '#/components/schemas/ApiConfig',
        components
    });
    const served = {
        ...toApiV1PublicConfiguration({
            apiBaseUrl: 'https://api.example.test',
            wsBaseUrl: 'wss://api.example.test',
            rtcReplacedLayoutOverlapMs: 7_000,
            build: null
        }),
        serverPeerId: 'default-qbox-server',
        wsTopicPolicy: NO_DECLARATIONS
    };
    const { rtcReplacedLayoutOverlapMs: _rtcReplacedLayoutOverlapMs, ...olderServer } = served;

    expect(validate(served), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(olderServer)).toBe(false);
    expect(validate({ ...served, rtcReplacedLayoutOverlapMs: MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS + 1 })).toBe(false);
    expect(validate({ ...served, rtcReplacedLayoutOverlapMs: -1 })).toBe(false);
});

it('describes the WS topic policy on /api/config exactly as the server states it', () => {
    const validate = addFormats(new Ajv({ allErrors: true, strict: false, formats: { int64: true } })).compile({
        $ref: '#/components/schemas/ApiConfig',
        components
    });
    const wsTopicPolicy = {
        ...NO_DECLARATIONS,
        topics: [
            { topicId: 'app.chat', participation: 'members', fanout: 'none' },
            { topicId: 'room.feed', typeId: 'feed.v1', participation: 'granted', fanout: 'outbox' }
        ],
        proxyRoutes: [
            { from: { typeId: 'move.v1' }, fanout: 'outbox', suppressDefaultFanout: false },
            { from: { topicId: 'app.chat' }, suppressDefaultFanout: true }
        ]
    };
    const served = {
        ...toApiV1PublicConfiguration({
            apiBaseUrl: 'https://api.example.test',
            wsBaseUrl: 'wss://api.example.test',
            rtcReplacedLayoutOverlapMs: 7_000,
            build: null
        }),
        serverPeerId: 'default-qbox-server',
        wsTopicPolicy
    };
    const { wsTopicPolicy: _wsTopicPolicy, ...olderServer } = served;
    const [topic] = wsTopicPolicy.topics;
    const [route] = wsTopicPolicy.proxyRoutes;
    const withPolicy = (policy: object) => validate({ ...served, wsTopicPolicy: policy });

    expect(validate(served), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(olderServer)).toBe(false);
    // The server accepts an empty selector field and an empty declared type id, and never matches either.
    expect(withPolicy({ ...wsTopicPolicy, topics: [{ ...topic, typeId: '' }] })).toBe(true);
    expect(withPolicy({ ...wsTopicPolicy, proxyRoutes: [{ ...route, from: { topicId: '', typeId: 'move.v1' } }] }))
        .toBe(true);
    expect(withPolicy({ ...wsTopicPolicy, defaultFanout: 'stored' })).toBe(false);
    expect(withPolicy({ ...wsTopicPolicy, allowImplicitUserTopics: 'true' })).toBe(false);
    const { maxPayloadBytes: _maxPayloadBytes, ...withoutServerLimit } = wsTopicPolicy;
    expect(withPolicy(withoutServerLimit)).toBe(false);
    expect(withPolicy({ ...wsTopicPolicy, maxPayloadBytes: '65536' })).toBe(false);
    expect(withPolicy({ ...wsTopicPolicy, maxPayloadBytes: -1 })).toBe(false);
    expect(withPolicy({ ...wsTopicPolicy, topics: [{ ...topic, participation: 'all' }] })).toBe(false);
    expect(withPolicy({ ...wsTopicPolicy, topics: [{ ...topic, fanout: undefined }] })).toBe(false);
    expect(withPolicy({ ...wsTopicPolicy, topics: [{ ...topic, maxPayloadBytes: 1_024 }] })).toBe(true);
    expect(withPolicy({ ...wsTopicPolicy, topics: [{ ...topic, maxPayloadBytes: '1024' }] })).toBe(false);
    expect(withPolicy({ ...wsTopicPolicy, topics: [{ ...topic, maxPayloadBytes: -1 }] })).toBe(false);
    for (const scope of ['app', 'room', 'world']) {
        expect(withPolicy({ ...wsTopicPolicy, topics: [{ ...topic, scope }] })).toBe(true);
    }
    expect(withPolicy({ ...wsTopicPolicy, topics: [{ ...topic, scope: 'planet' }] })).toBe(false);
    expect(withPolicy({ ...wsTopicPolicy, topics: [{ ...topic, scope: 1 }] })).toBe(false);
    expect(withPolicy({ ...wsTopicPolicy, proxyRoutes: [{ ...route, from: {} }] })).toBe(false);
    expect(withPolicy({ ...wsTopicPolicy, proxyRoutes: [{ from: route.from }] })).toBe(false);
});

it('requires the build on the clock answer: the commit and its commit time, or null', async () => {
    const validate = addFormats(new Ajv({ allErrors: true, strict: false, formats: { int64: true } })).compile({
        $ref: '#/components/schemas/ServerTimeResponse',
        components
    });
    const build = { id: 'b1d5e0c4a7f2963e8d0b1c2a3f4e5d6c7b8a9f01', committedAtEpochMs: 1_799_999_000_000 };
    const readServedTime = async (served: PlatformBuild | null) =>
        await (await createConfigRouteTestApp({ build: served }).request('/api/time')).json() as ServerTimeResponse;
    const served = await readServedTime(build);
    const { build: _build, ...olderServer } = served;
    const withBuild = (value: object) => validate({ ...served, build: value });

    expect(served.build).toEqual(build);
    expect(validate(served), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(await readServedTime(null)), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(await readServedTime({ ...build, id: 'f'.repeat(64) })), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(olderServer)).toBe(false);
    expect(withBuild({ id: build.id })).toBe(false);
    expect(withBuild({ committedAtEpochMs: build.committedAtEpochMs })).toBe(false);
    expect(withBuild({ ...build, id: build.id.slice(0, 12) })).toBe(false);
    expect(withBuild({ ...build, committedAtEpochMs: -1 })).toBe(false);
    expect(withBuild({ ...build, branch: 'main' })).toBe(false);
});

it('describes checkpoint saves as standalone group updates', () => {
    const validate = addFormats(new Ajv({ strict: false, formats: { int64: true } })).compile({
        $ref: '#/components/schemas/UpdateGroupRequest',
        components
    });
    const save = { roomCheckpoint: { expectedDirectorEpoch: 1, expectedRevision: 0, value: {} } };
    expect(validate(save)).toBe(true);
    expect(validate({ ...save, actorPrincipalId: 'alice', actorSessionId: 'seat', reason: 'save' })).toBe(true);
    expect(validate({ ...save, displayName: 'New name' })).toBe(false);
    expect(validate({ ...save, metadata: {} })).toBe(false);
    expect(validate({ displayName: 'New name', metadata: {} })).toBe(true);
    const lastRevision = { ...save.roomCheckpoint, expectedRevision: Number.MAX_SAFE_INTEGER - 1 };
    expect(validate({ roomCheckpoint: lastRevision })).toBe(true);
    expect(validate({ roomCheckpoint: { ...lastRevision, expectedRevision: Number.MAX_SAFE_INTEGER } })).toBe(false);
});
