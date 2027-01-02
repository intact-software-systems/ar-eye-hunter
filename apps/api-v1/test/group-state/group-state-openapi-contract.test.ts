import { Ajv2020 } from 'ajv/dist/2020.js';
import { test } from 'bun:test';
import { Hono } from 'hono';
import assert from 'node:assert/strict';

import { GROUP_TEXT_LIMITS } from '@shared/api/group-directory/group-text-limits.ts';
import { decodeRoomMoveListChange, ROOM_MOVE_LIST_REFUSALS } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { ROOM_MOVE_LIST_LIMITS } from '@shared/api/room-move-lists/room-move-list.ts';

import { installApiDocumentationRoutes } from '../../src/routes/swagger-routes.ts';

interface OpenApiSchema {
    readonly $ref?: string;
    readonly type?: string | readonly string[];
    readonly items?: { readonly $ref?: string; };
    readonly enum?: readonly string[];
    readonly const?: string;
    readonly default?: string | number;
    readonly minimum?: number;
    readonly maximum?: number;
    readonly maxLength?: number;
    readonly maxItems?: number;
    readonly additionalProperties?: boolean;
    readonly oneOf?: readonly OpenApiSchema[];
    readonly required?: readonly string[];
    readonly properties?: Readonly<Record<string, OpenApiSchema>>;
}

interface OpenApiOperation {
    readonly parameters?: readonly { readonly name?: string; readonly schema?: OpenApiSchema; }[];
    readonly security?: readonly Record<string, readonly string[]>[];
    readonly requestBody?: {
        readonly content?: {
            readonly 'application/json'?: { readonly schema?: OpenApiSchema; };
        };
    };
    readonly responses?: Readonly<
        Record<string, {
            readonly $ref?: string;
            readonly content?: {
                readonly 'application/json'?: { readonly schema?: OpenApiSchema; };
            };
        }>
    >;
}

interface OpenApiDocument {
    readonly paths: Readonly<Record<string, Readonly<Record<string, OpenApiOperation>>>>;
    readonly components: { readonly schemas: Readonly<Record<string, OpenApiSchema>>; };
}

interface GroupResponseSchemaContract {
    readonly reference?: string;
    readonly arrayItemReference?: string;
    readonly oneOf?: readonly OpenApiSchema[];
}

interface GroupOperationContract {
    readonly path: string;
    readonly method: 'get' | 'post' | 'put';
    readonly requestSchema?: string;
    readonly status: '200' | '201';
    readonly responseSchema: GroupResponseSchemaContract;
}

const GROUP_PATH = '/api/state/apps/{applicationId}/workspaces/{workspaceId}/groups';
const CLIENT_PATH = '/api/state/apps/{applicationId}/workspaces/{workspaceId}/clients/{principalId}';
const GROUP_ID_PATH = `${GROUP_PATH}/{groupId}`;
const GROUP_OPERATION_CONTRACTS: readonly GroupOperationContract[] = [
    {
        path: `${GROUP_PATH}/quick-join`,
        method: 'post',
        requestSchema: 'QuickJoinGroupRequest',
        status: '200',
        responseSchema: { reference: 'QuickJoinGroupResult' }
    },
    {
        path: GROUP_PATH,
        method: 'get',
        status: '200',
        responseSchema: { arrayItemReference: 'GroupSnapshot' }
    },
    {
        path: GROUP_PATH,
        method: 'post',
        requestSchema: 'CreateGroupRequest',
        status: '201',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: GROUP_ID_PATH,
        method: 'get',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: GROUP_ID_PATH,
        method: 'put',
        requestSchema: 'UpdateGroupRequest',
        status: '200',
        responseSchema: {
            oneOf: [
                { $ref: '#/components/schemas/GroupSnapshot' },
                { type: 'object', required: ['roomRef'], additionalProperties: false, properties: { roomRef: { $ref: '#/components/schemas/GroupRef' } } }
            ]
        }
    },
    {
        path: `${GROUP_ID_PATH}/checkpoint`,
        method: 'get',
        status: '200',
        responseSchema: { reference: 'RoomCheckpointRead' }
    },
    {
        path: `${GROUP_ID_PATH}/move-list`,
        method: 'get',
        status: '200',
        responseSchema: { reference: 'RoomMoveListRead' }
    },
    {
        path: `${GROUP_ID_PATH}/move-list/shares/{deal}`,
        method: 'get',
        status: '200',
        responseSchema: { reference: 'RoomShare' }
    },
    {
        path: `${GROUP_ID_PATH}/move-list`,
        method: 'post',
        requestSchema: 'RoomMoveListChange',
        status: '200',
        responseSchema: { reference: 'RoomMoveListOutcome' }
    },
    {
        path: `${GROUP_ID_PATH}/move-list/turn-alerts`,
        method: 'post',
        requestSchema: 'RoomTurnAlertChange',
        status: '200',
        responseSchema: { reference: 'RoomTurnAlertOutcome' }
    },
    {
        path: `${GROUP_ID_PATH}/events`,
        method: 'get',
        status: '200',
        responseSchema: { arrayItemReference: 'GroupEvent' }
    },
    {
        path: `${GROUP_ID_PATH}/events/page`,
        method: 'get',
        status: '200',
        responseSchema: { reference: 'GroupEventPage' }
    },
    {
        path: `${GROUP_ID_PATH}/director/appoint`,
        method: 'post',
        requestSchema: 'AppointGroupDirectorRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/join`,
        method: 'post',
        requestSchema: 'JoinGroupRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/invites/accept`,
        method: 'post',
        requestSchema: 'AcceptGroupInviteRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/join-code/rotate`,
        method: 'post',
        requestSchema: 'RotateGroupJoinCodeRequest',
        status: '200',
        responseSchema: { reference: 'GroupJoinCodeResponse' }
    },
    {
        path: `${GROUP_ID_PATH}/invites/{principalId}`,
        method: 'post',
        requestSchema: 'CreateGroupInviteRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/invites/{principalId}/revoke`,
        method: 'post',
        requestSchema: 'RevokeGroupInviteRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/members/{principalId}/remove`,
        method: 'post',
        requestSchema: 'RemoveGroupMemberRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/members/{principalId}/ban`,
        method: 'post',
        requestSchema: 'BanGroupMemberRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/members/{principalId}/unban`,
        method: 'post',
        requestSchema: 'UnbanGroupMemberRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/members/{principalId}/role`,
        method: 'put',
        requestSchema: 'SetGroupMemberRoleRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/publication-grants/{principalId}/grant`,
        method: 'post',
        requestSchema: 'GrantGroupPublicationRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/publication-grants/{principalId}/revoke`,
        method: 'post',
        requestSchema: 'RevokeGroupPublicationRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/owner/transfer`,
        method: 'post',
        requestSchema: 'TransferGroupOwnershipRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/members/{principalId}`,
        method: 'put',
        requestSchema: 'SelfUpsertGroupMemberRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/sessions/{sessionId}`,
        method: 'put',
        requestSchema: 'ConnectGroupPresenceSessionRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/sessions/{sessionId}/heartbeat`,
        method: 'post',
        requestSchema: 'HeartbeatGroupPresenceSessionRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/sessions/{sessionId}/disconnect`,
        method: 'post',
        requestSchema: 'DisconnectGroupPresenceSessionRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/sessions/{sessionId}/drain`,
        method: 'post',
        requestSchema: 'DrainGroupPresenceSessionRequest',
        status: '200',
        responseSchema: { reference: 'GroupSnapshot' }
    },
    {
        path: `${GROUP_ID_PATH}/sessions/{sessionId}/subscribe`,
        method: 'post',
        requestSchema: 'SubscribeGroupTopicRequest',
        status: '200',
        responseSchema: { reference: 'GroupTopicSubscriptionResult' }
    },
    {
        path: `${GROUP_ID_PATH}/sessions/{sessionId}/unsubscribe`,
        method: 'post',
        requestSchema: 'UnsubscribeGroupTopicRequest',
        status: '200',
        responseSchema: { reference: 'GroupTopicSubscriptionResult' }
    },
    {
        path: `${GROUP_ID_PATH}/sessions/{sessionId}/subscriptions`,
        method: 'get',
        status: '200',
        responseSchema: { reference: 'GroupTopicSubscriptionList' }
    }
];

test(
    'group OpenAPI retains every route method, request, and success response contract',
    async () => {
        const response = await installApiDocumentationRoutes(new Hono()).request(
            '/api/openapi.json'
        );
        const document = await response.json() as OpenApiDocument;

        for (const expected of GROUP_OPERATION_CONTRACTS) {
            const routePath = expected.method === 'get'
                ? expected.path
                : `${expected.path}/requests/{requestId}`;
            const operation = document.paths[routePath]?.[expected.method];
            assert.ok(operation, `${expected.method.toUpperCase()} ${routePath}`);
            assert.deepEqual(operation.security, [{
                bearerAuth: [],
                clientIdHeader: []
            }]);
            assertOpenApiRequestSchema(operation, expected);
            assertOpenApiResponseSchema(operation, expected);
        }
    }
);

test('publication grant requests name every permission field and admit no other', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const document = await response.json() as OpenApiDocument;
    for (const name of ['GrantGroupPublicationRequest', 'RevokeGroupPublicationRequest']) {
        const request = document.components.schemas[name];
        assert.equal(request.additionalProperties, false, name);
        assert.deepEqual(request.required, ['topicId', 'publish', 'subscribe'], name);
        assert.deepEqual(Object.keys(request.properties ?? {}), ['topicId', 'publish', 'subscribe', 'reason'], name);
        assert.equal(request.properties?.topicId.$ref, '#/components/schemas/RallarWsUserTopicId', name);
        for (const permission of ['publish', 'subscribe']) {
            assert.equal(request.properties?.[permission].type, 'boolean', `${name}.${permission}`);
            assert.equal(request.properties?.[permission].default, undefined, `${name}.${permission}`);
        }
    }
    for (const action of ['grant', 'revoke']) {
        const path = `${GROUP_ID_PATH}/publication-grants/{principalId}/${action}/requests/{requestId}`;
        assert.deepEqual(
            Object.keys(document.paths[path]?.post?.responses ?? {}),
            ['200', '400', '401', '403', '409'],
            path
        );
    }
});

test('a topic subscription row names its session, principal, topic, asserting generation and lease, and nothing else', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const row = (await response.json() as OpenApiDocument).components.schemas.GroupTopicSubscription;
    const keys = ['sessionId', 'principalId', 'topicId', 'connectionGenerationId', 'leaseExpiresAtEpochMs'];

    assert.equal(row.additionalProperties, false);
    assert.deepEqual(row.required, keys);
    assert.deepEqual(Object.keys(row.properties ?? {}), keys);
});

test('topic subscription requests name the topic and the asserting generation and admit no other', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const document = await response.json() as OpenApiDocument;
    for (const name of ['SubscribeGroupTopicRequest', 'UnsubscribeGroupTopicRequest']) {
        const request = document.components.schemas[name];
        assert.equal(request.additionalProperties, false, name);
        assert.deepEqual(request.required, ['topicId', 'connectionGenerationId'], name);
        assert.deepEqual(Object.keys(request.properties ?? {}), ['topicId', 'connectionGenerationId', 'reason'], name);
        assert.equal(request.properties?.topicId.$ref, '#/components/schemas/RallarWsUserTopicId', name);
    }
    for (const action of ['subscribe', 'unsubscribe']) {
        const path = `${GROUP_ID_PATH}/sessions/{sessionId}/${action}/requests/{requestId}`;
        assert.deepEqual(
            Object.keys(document.paths[path]?.post?.responses ?? {}),
            ['200', '400', '401', '403', '409'],
            path
        );
    }
    assert.deepEqual(
        Object.keys(document.paths[`${GROUP_ID_PATH}/sessions/{sessionId}/subscriptions`]?.get?.responses ?? {}),
        ['200', '401', '403', '503']
    );
});

test('presence connect and heartbeat require the nullable publication key the session carries', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const document = await response.json() as OpenApiDocument;
    const schemas = document.components.schemas;
    const publicationKeyReference = '#/components/schemas/GroupPresencePublicationKey';
    for (const name of ['ConnectGroupPresenceSessionRequest', 'HeartbeatGroupPresenceSessionRequest', 'GroupPresenceSession']) {
        assert.ok(schemas[name].required?.includes('publicationKey'), name);
        assert.deepEqual(
            schemas[name].properties?.publicationKey,
            { oneOf: [{ $ref: publicationKeyReference }, { type: 'null' }] },
            name
        );
    }
    assert.equal(schemas.DisconnectGroupPresenceSessionRequest.properties?.publicationKey, undefined);
    const publicationKey = schemas.GroupPresencePublicationKey;
    assert.equal(publicationKey.additionalProperties, false);
    assert.deepEqual(publicationKey.required, ['keyId', 'publicJwk']);
    assert.equal(publicationKey.properties?.publicJwk.$ref, '#/components/schemas/EcdsaP256PublicJwk');
    const publicJwk = schemas.EcdsaP256PublicJwk;
    assert.equal(publicJwk.additionalProperties, false);
    assert.deepEqual(publicJwk.required, ['kty', 'crv', 'x', 'y']);
    assert.deepEqual(publicJwk.properties?.kty.enum, ['EC']);
    assert.deepEqual(publicJwk.properties?.crv.enum, ['P-256']);
});

test('a presence session carries its required nullable drain mark, and a drain or disconnect names its generation and principal', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const document = await response.json() as OpenApiDocument;
    const schemas = document.components.schemas;
    const session = schemas.GroupPresenceSession;
    assert.ok(session.required?.includes('drainingAtEpochMs'));
    assert.deepEqual(session.properties?.drainingAtEpochMs?.type, ['integer', 'null']);
    assert.equal(session.properties?.drainingAtEpochMs?.minimum, 1);
    const drain = schemas.DrainGroupPresenceSessionRequest;
    assert.deepEqual(drain.required, ['generationId']);
    assert.deepEqual(Object.keys(drain.properties ?? {}).toSorted(), ['generationId', 'principalId', 'reason']);
    const disconnect = schemas.DisconnectGroupPresenceSessionRequest;
    assert.deepEqual(disconnect.required, ['generationId']);
    assert.deepEqual(disconnect.properties?.principalId?.type, 'string');
});

test('directory OpenAPI exposes opt-in peer ordering and mandatory nullable RTT', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const document = await response.json() as OpenApiDocument;
    const operation = document.paths['/api/state/apps/{applicationId}/workspaces/{workspaceId}/group-directory'].get;
    const order = operation.parameters?.find((parameter) => parameter.name === 'order')?.schema;
    assert.deepEqual(order?.enum, ['online-members', 'peer-rtt']);
    assert.equal(order?.default, 'online-members');
    const entry = document.components.schemas.GroupDirectoryEntry;
    assert.ok(entry.required?.includes('peerRttMs'));
    assert.deepEqual(entry.properties?.peerRttMs.type, ['number', 'null']);
});

test('creating and updating a group state the longest name, slug and description', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const { schemas } = (await response.json() as OpenApiDocument).components;
    for (const schema of [schemas.CreateGroupRequest, schemas.UpdateGroupRequest]) {
        for (const [field, maxLength] of Object.entries(GROUP_TEXT_LIMITS)) {
            assert.equal(schema.properties?.[field].maxLength, maxLength, field);
        }
    }
});

test('the move list documents every refusal, its limits and no trust value that names the server', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const { schemas } = (await response.json() as OpenApiDocument).components;
    assert.deepEqual(schemas.RoomMoveListRefusal.enum, [...ROOM_MOVE_LIST_REFUSALS]);
    assert.equal(schemas.RoomMove.properties?.number.maximum, ROOM_MOVE_LIST_LIMITS.moves);
    assert.equal(schemas.RoomMoveListSeat.properties?.seat.maximum, ROOM_MOVE_LIST_LIMITS.seats);
    const { dice, sides } = schemas.RoomRoll.properties!;
    assert.deepEqual([dice.maximum, sides.maximum], [ROOM_MOVE_LIST_LIMITS.rollDice, ROOM_MOVE_LIST_LIMITS.rollSides]);
    assert.equal(schemas.RoomMove.properties?.rolled.maxItems, ROOM_MOVE_LIST_LIMITS.rollDice);
    assert.deepEqual(schemas.RoomMoveListResult.properties?.trust.enum, ['player-agreed', 'player-reported']);
});

test('the move list documents an opening, a deal, a pass, a proof and a take as the server reads them', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const { components } = await response.json() as OpenApiDocument;
    const accepts = new Ajv2020({ strict: false }).compile({ components, $ref: '#/components/schemas/RoomMoveListChange' });
    const deal = { action: 'deal', listId: 'list-1', expectedNumber: 1, values: ['a', 'b'], handSize: 1, pass: { count: 1, offset: 1 } };
    const pass = { action: 'pass', listId: 'list-1', deal: 1, values: ['a'] };
    const proof = { deal: 1, holds: ['a'], lacks: [] };
    const take = { deal: 1, count: 2 };
    const append = { action: 'append', listId: 'list-1', expectedNumber: 2, value: null, proof, take };
    const open = { action: 'open', listId: 'list-1', rulesId: 'rules@1', seatCount: 4 };
    for (const change of [open, deal, { ...deal, handSize: 0, pass: null }, pass, append]) {
        assert.deepEqual(decodeRoomMoveListChange(change), change);
        assert.ok(accepts(change), JSON.stringify(accepts.errors));
    }
    const invalid = [
        { ...open, seatCount: 0 },
        { ...open, seatCount: ROOM_MOVE_LIST_LIMITS.seats + 1 },
        { ...deal, values: ['a', 'a'] },
        { ...deal, handSize: undefined },
        { ...deal, handSize: -1 },
        { ...deal, take },
        { ...deal, pass: { count: 0, offset: 1 } },
        { ...pass, expectedNumber: 2 },
        { ...append, proof: { ...proof, seat: 1 } },
        { ...append, take: { ...take, count: 0 } },
        { ...append, take: { ...take, values: ['a'] } }
    ];
    for (const change of invalid) {
        assert.throws(() => decodeRoomMoveListChange(change));
        assert.equal(accepts(change), false);
    }
});

test('group creation documents closed retention intent and bounded temporary grace', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const document = await response.json() as OpenApiDocument;
    const create = document.components.schemas.CreateGroupRequest;
    assert.equal(create.properties?.retention.$ref, '#/components/schemas/GroupRetentionIntent');
    assert.equal(create.required?.includes('retention'), false);
    const choices = document.components.schemas.GroupRetentionIntent?.oneOf;
    assert.equal(choices?.length, 2);
    const persistent = choices?.find((choice) => choice.properties?.mode.enum?.includes('persistent'));
    const temporary = choices?.find((choice) => choice.properties?.mode.enum?.includes('temporary'));
    assert.equal(persistent?.additionalProperties, false);
    assert.deepEqual(persistent?.required, ['mode']);
    assert.deepEqual(Object.keys(persistent?.properties ?? {}), ['mode']);
    assert.equal(temporary?.additionalProperties, false);
    assert.deepEqual(temporary?.required, ['mode']);
    assert.deepEqual(temporary?.properties?.reconnectGraceMs, {
        type: 'integer',
        minimum: 1_000,
        maximum: 86_400_000,
        default: 600_000
    });
    assert.equal(document.components.schemas.UpdateGroupRequest.properties?.retention, undefined);
});

function assertOpenApiRequestSchema(
    operation: OpenApiOperation,
    expected: GroupOperationContract
): void {
    if (expected.requestSchema) {
        assert.equal(
            operation.requestBody?.content?.['application/json']?.schema?.$ref,
            `#/components/schemas/${expected.requestSchema}`
        );
    }
    else {
        assert.equal(operation.requestBody, undefined);
    }
}

function assertOpenApiResponseSchema(
    operation: OpenApiOperation,
    expected: GroupOperationContract
): void {
    const responseSchema = operation.responses?.[expected.status]
        ?.content?.['application/json']?.schema;
    const expectedReference = expected.responseSchema.reference;

    if (expected.responseSchema.oneOf) {
        assert.deepEqual(responseSchema?.oneOf, expected.responseSchema.oneOf);
    }
    else if (expectedReference) {
        assert.equal(
            responseSchema?.$ref,
            `#/components/schemas/${expectedReference}`
        );
    }
    else {
        assert.equal(responseSchema?.type, 'array');
        assert.equal(
            responseSchema?.items?.$ref,
            `#/components/schemas/${expected.responseSchema.arrayItemReference}`
        );
    }
}

test('organizers can bind lobby registration to a phase in the published program revision', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const document = await response.json() as OpenApiDocument;
    const lobby = document.components.schemas.UpdateGroupRequest.properties?.roomLobby;
    const binding = lobby?.oneOf?.find((command) => command.properties?.operation.const === 'set-registration-boundary');
    assert.ok(binding);
    assert.deepEqual(new Set(binding.required), new Set(['operation', 'expectedRevision', 'expectedProgramRevision', 'program', 'phase']));
    assert.equal(binding.additionalProperties, false);
});

test('generated event clients can offer or settle an organizer handover and read its private identity', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const document = await response.json() as OpenApiDocument;
    const { RoomEventCommand, RoomEventView } = document.components.schemas;
    for (const [action, field] of [['offer-handover', 'recipientId'], ['accept-handover', 'offerId'], ['cancel-handover', 'offerId']]) {
        const command = RoomEventCommand.oneOf?.find((schema) => schema.properties?.action.const === action);
        assert.deepEqual(command?.required, ['action', field]);
        assert.equal(command?.properties?.[field].type, 'string');
        assert.equal(command?.additionalProperties, false);
    }
    assert.ok(RoomEventView.required?.includes('handover'));
    const handover = RoomEventView.properties?.handover;
    assert.deepEqual(handover?.type, ['object', 'null']);
    assert.deepEqual(handover?.required, ['offerId', 'offeredBy', 'recipientId', 'expiresAt']);
    assert.equal(handover?.properties?.expiresAt.type, 'integer');
});

test('event views document a nullable expired offer with a mandatory numeric deadline', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const { components } = await response.json() as OpenApiDocument;
    const view = components.schemas.RoomEventView;
    assert.ok(view.required?.includes('lastExpiredOffer'));
    assert.deepEqual(view.properties?.lastExpiredOffer.oneOf, [
        { allOf: [{ $ref: '#/components/schemas/EventCourtOffer' }, { type: 'object', properties: { deadline: { type: 'integer' } } }] },
        { type: 'null' }
    ]);
    assert.ok(components.schemas.EventCourtOffer.required?.includes('deadline'));
});

test('both event pages name an expired cursor in their contract', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const { paths } = await response.json() as OpenApiDocument;
    for (const path of [`${GROUP_ID_PATH}/events/page`, `${CLIENT_PATH}/events/page`]) {
        assert.deepEqual(paths[path]?.get?.responses?.['410'], { $ref: '#/components/responses/StateEventCursorExpired' }, path);
    }
});

test('the published event view accepts private queue and evening progress only in their documented shapes', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const { components } = await response.json() as OpenApiDocument;
    const accepts = new Ajv2020({ strict: false }).compile({ components, $ref: '#/components/schemas/RoomEventView' });
    const view = {
        lobby: { applicationId: 'night', workspaceId: 'default', groupId: 'evening' },
        principalId: 'player',
        isOrganizer: false,
        revision: 3,
        closesAt: 1000,
        closed: false,
        courts: [{ groupId: 'board', activity: 'checkers', capacity: 2, occurrence: 1, availableSeats: 0 }],
        queue: null,
        proposals: [],
        offer: null,
        handover: null,
        lastExpiredOffer: null
    };
    const progress = {
        ...view,
        queue: { id: 'party', players: ['player'], activity: 'checkers' },
        queuePosition: 1,
        eveningPoints: 0,
        eveningStanding: { rank: 2, tied: true, participants: 3 }
    };
    assert.ok(accepts(view));
    assert.ok(accepts(progress), JSON.stringify(accepts.errors));
    for (const accepted of ['server-validated', 'player-agreed']) {
        assert.ok(accepts({ ...view, courts: [{ ...view.courts[0], accepted }] }), JSON.stringify(accepts.errors));
    }
    for (const accepted of [true, 'player-reported']) {
        assert.ok(!accepts({ ...view, courts: [{ ...view.courts[0], accepted }] }));
    }
    assert.ok(!accepts({ ...progress, queuePosition: 0 }));
    assert.ok(!accepts({ ...progress, eveningPoints: -1 }));
    assert.ok(!accepts({ ...progress, eveningStanding: { rank: 1, participants: 3 } }));
    assert.ok(!accepts({ ...progress, eveningStanding: { ...progress.eveningStanding, players: [] } }));
});

test('the court launch request accepts only a claimed offer with its exact fields', async () => {
    const response = await installApiDocumentationRoutes(new Hono()).request('/api/openapi.json');
    const { paths, components } = await response.json() as OpenApiDocument;
    const launch = paths[`${GROUP_ID_PATH}/event/launch/{action}`].post;
    const schema = launch.requestBody?.content?.['application/json']?.schema;
    assert.ok(schema);
    const accepts = new Ajv2020({ strict: false, validateFormats: false }).compile({ components, ...schema });
    const code = 'a'.repeat(64);
    const offer = { groupId: 'court', occurrence: 1, partyId: 'party', offerRevision: 1, deadline: null };
    assert.ok(accepts({ code, offer }), JSON.stringify(accepts.errors));
    const invalid = [{ ...offer, deadline: 1000 }, { ...offer, returnUrl: 'https://example.com' }];
    assert.deepEqual(invalid.filter((offer) => accepts({ code, offer })), []);
});
