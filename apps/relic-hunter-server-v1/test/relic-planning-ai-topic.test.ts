import {
    decodeRelicPlanningAiSuggestion,
    RELIC_PLANNING_AI_PROMPT,
    RELIC_PLANNING_AI_SCHEMA_ID,
    RELIC_PLANNING_AI_SCHEMA_VERSION,
    RELIC_PLANNING_AI_SUGGESTION_SCHEMA,
    RELIC_TOPICS,
    RELIC_TYPES,
    toRelicRoomGroupRef
} from '@relic-hunters/mod.ts';
import { decodeRallarServerAiJsonRequest } from '@shared-server/rallar-ai/decode-rallar-server-ai-json-request.ts';
import type {
    RallarServerAiWebSocketListener,
    RallarServerAiWebSocketMessageContext,
    RallarServerAiWebSocketPort,
    RallarServerAiWebSocketTopicDefinition
} from '@shared-server/rallar-ai/install-rallar-server-ai-websocket-topic.ts';
import type { JsonWireObject } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import type {
    RallarServerWsPublishInputDto,
    RallarServerWsPublishStatus
} from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import { newALRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { describe, expect, it, spyOn } from 'bun:test';
import { RELIC_PLANNING_AI_CONTEXT_FIXTURE } from '../../../packages/tests/relic-hunters/relic-planning-ai-context-fixture.ts';
import { installRelicPlanningAiTopic } from '../src/relic-planning-ai-topic.ts';

const SERVER_PEER_ID = 'default-qbox-server';
const ASKER_SESSION_ID = 'alice-session';
const REF = toRelicRoomGroupRef('room-1');
const MEMBER_CONTEXT: RallarServerAiWebSocketMessageContext = {
    senderId: ASKER_SESSION_ID,
    roomId: REF.groupId,
    roomRef: REF,
    authenticatedScope: undefined
};

/** The router as the planning topic meets it: a request is validated, then authorized, then handled. */
function createRouterDouble(
    statusOf: (input: RallarServerWsPublishInputDto) => RallarServerWsPublishStatus = () => 'queued-outbox'
) {
    const state: {
        topic: RallarServerAiWebSocketTopicDefinition | null;
        listener: RallarServerAiWebSocketListener | null;
    } = { topic: null, listener: null };
    const publications: RallarServerWsPublishInputDto[] = [];
    const requests: ALMessage[] = [];
    const port: RallarServerAiWebSocketPort = {
        defineTopic: (definition) => {
            state.topic = definition;
        },
        on: (_selector, listener) => {
            state.listener = listener;
            return () => true;
        },
        publish: (input) => {
            publications.push(input);
            return Promise.resolve({
                fanout: input.fanout ?? 'live-only',
                status: statusOf(input),
                message: input.message,
                entries: []
            });
        }
    };
    async function route(requestJson: JsonWireObject, context: RallarServerAiWebSocketMessageContext): Promise<void> {
        if (state.topic === null || state.listener === null) {
            throw new Error('Expected the planning topic and its listener');
        }
        if (!state.topic.validate(requestJson)) {
            return;
        }
        const raw = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: context.senderId,
                route: newALRoute(RELIC_TOPICS.aiPlanning, context.roomId ?? 'world', 'planning-request-1'),
                toPeerId: SERVER_PEER_ID,
                typeId: RELIC_TYPES.aiPlanningRequest,
                resource: requestJson,
                options: { groupRef: context.roomRef, reliability: 'at-least-once', ack: 'receiver', traceId: 'trace-relic-planning-request' }
            }
        );
        requests.push(raw);
        const message = { payload: decodeRallarServerAiJsonRequest(requestJson), raw };
        if (!await state.topic.authorize(message, context)) {
            return;
        }
        await state.listener(message, context);
    }
    return { state, publications, requests, port, route };
}

function installPlanningTopic(
    websocket: RallarServerAiWebSocketPort,
    canRequestPlanning: () => Promise<boolean> = async () => true,
    readPrincipalId: () => Promise<string | undefined> = async () => 'alice'
): void {
    installRelicPlanningAiTopic({ websocket, serverSenderId: SERVER_PEER_ID, canRequestPlanning, readPrincipalId });
}

function planningRequest(overrides: Partial<JsonWireObject> = {}): JsonWireObject {
    return {
        requestId: 'relic-planning:room-1:r1:alice',
        schemaId: RELIC_PLANNING_AI_SCHEMA_ID,
        schemaVersion: RELIC_PLANNING_AI_SCHEMA_VERSION,
        schema: RELIC_PLANNING_AI_SUGGESTION_SCHEMA as JsonWireObject,
        prompt: RELIC_PLANNING_AI_PROMPT,
        context: JSON.parse(JSON.stringify(RELIC_PLANNING_AI_CONTEXT_FIXTURE)),
        baseStateRevision: 'relic-planning-ai-v1|room-1|r1',
        dedupeKey: 'relic-planning-ai:room-1:1:alice',
        ...overrides
    } as JsonWireObject;
}

describe('the Relic planning AI topic', () => {
    it('rejects spectators before generation and rechecks before publishing', async () => {
        const router = createRouterDouble();
        let allowed = false;
        installPlanningTopic(router.port, async () => allowed);
        await router.route(planningRequest(), MEMBER_CONTEXT);
        expect(router.publications).toEqual([]);
        allowed = true;
        await router.route(planningRequest(), MEMBER_CONTEXT);
        expect(router.publications[0]?.message.payload.typeId).toBe(RELIC_TYPES.aiPlanningReply);
        const changing = createRouterDouble();
        let checks = 0;
        installPlanningTopic(changing.port, async () => ++checks < 3);
        await expect(changing.route(planningRequest(), MEMBER_CONTEXT)).rejects.toThrow('current expedition participant');
        expect(changing.publications).toEqual([]);
    });

    it('defines the planning request as a room command to the server', () => {
        const router = createRouterDouble();
        installPlanningTopic(router.port);

        expect(router.state.topic).toMatchObject({
            topicId: RELIC_TOPICS.aiPlanning,
            typeId: RELIC_TYPES.aiPlanningRequest,
            scope: 'room',
            fanout: 'none',
            maxPayloadBytes: 32 * 1024
        });
    });

    it('answers a member\'s request once, to the asking session, with a legal suggestion for its turn', async () => {
        const router = createRouterDouble();
        installPlanningTopic(router.port);

        await router.route(planningRequest(), MEMBER_CONTEXT);

        expect(router.publications.filter(isPlanningReply)).toHaveLength(1);
        const reply = router.publications[0]!;
        expect(reply.fanout).toBe('outbox');
        expect(reply.message.id.senderId).toBe(SERVER_PEER_ID);
        expect(reply.message.payload.typeId).toBe(RELIC_TYPES.aiPlanningReply);
        expect(reply.message.targets).toEqual({ mode: 'unicast', toPeerId: ASKER_SESSION_ID, groupRef: REF });
        const request = router.requests[0]!;
        expect(reply.message.actions).toEqual({ corrId: request.id.msgId, replyToMsgId: request.id.msgId });
        expect(reply.message.id.traceId).toBe('trace-relic-planning-request');
        const result = JSON.parse(reply.message.payload.resource);
        expect(result).toMatchObject({
            requestId: 'relic-planning:room-1:r1:alice',
            schemaId: RELIC_PLANNING_AI_SCHEMA_ID,
            schemaVersion: RELIC_PLANNING_AI_SCHEMA_VERSION,
            baseStateRevision: 'relic-planning-ai-v1|room-1|r1',
            validation: { ok: true }
        });
        expect(decodeRelicPlanningAiSuggestion(result.value, RELIC_PLANNING_AI_CONTEXT_FIXTURE).right).toEqual(result.value);
    });

    it('shows the suggestion to the hunter\'s other sessions in the room, live only and not to the asking session', async () => {
        const router = createRouterDouble();
        installPlanningTopic(router.port);

        await router.route(planningRequest(), MEMBER_CONTEXT);

        const [reply, proposal, ...others] = router.publications;
        expect(others).toEqual([]);
        expect(proposal!.fanout).toBe('live-only');
        expect(proposal!.message.id.senderId).toBe(SERVER_PEER_ID);
        expect(proposal!.message.payload.typeId).toBe(RELIC_TYPES.aiPlanningProposal);
        const { applicationId, workspaceId } = REF;
        expect(proposal!.message.targets).toMatchObject({
            mode: 'broadcast',
            scope: 'principal',
            groupRef: REF,
            principalRef: { applicationId, workspaceId, principalId: 'alice' },
            exceptPeerIds: [ASKER_SESSION_ID]
        });
        const answered = JSON.parse(reply!.message.payload.resource);
        expect(JSON.parse(proposal!.message.payload.resource)).toEqual({ ...answered, lifecycle: 'proposed' });
    });

    it('answers the asking session alone when its account is no longer known', async () => {
        const router = createRouterDouble();
        installPlanningTopic(router.port, async () => true, async () => undefined);

        await router.route(planningRequest(), MEMBER_CONTEXT);

        expect(router.publications.map((publication) => publication.message.payload.typeId))
            .toEqual([RELIC_TYPES.aiPlanningReply]);
    });

    it('keeps the answer when showing it to the other sessions fails', async () => {
        const router = createRouterDouble();
        installPlanningTopic(router.port, async () => true, () => Promise.reject(new Error('The session store is away.')));

        await router.route(planningRequest(), MEMBER_CONTEXT);

        expect(router.publications.filter(isPlanningReply)).toHaveLength(1);
    });

    it('shows nothing to the other sessions when the asking session could not be answered', async () => {
        const router = createRouterDouble(() => 'failed');
        installPlanningTopic(router.port);

        await router.route(planningRequest(), MEMBER_CONTEXT);

        expect(router.publications.map((publication) => publication.message.payload.typeId))
            .toEqual([RELIC_TYPES.aiPlanningReply]);
    });

    it('warns when the router reports that the other sessions were not reached', async () => {
        const router = createRouterDouble((input) => isPlanningReply(input) ? 'queued-outbox' : 'failed');
        installPlanningTopic(router.port);
        using warn = spyOn(console, 'warn').mockImplementation(() => undefined);

        await router.route(planningRequest(), MEMBER_CONTEXT);

        expect(router.publications).toHaveLength(2);
        expect(warn.mock.calls.flat().join(' ')).toContain('planning suggestion not shown');
    });

    it('answers no request for another schema', async () => {
        const router = createRouterDouble();
        installPlanningTopic(router.port);

        await router.route(planningRequest({ schemaId: 'relic-hunters.expedition-blueprint' }), MEMBER_CONTEXT);
        await router.route(planningRequest({ schemaVersion: '2' }), MEMBER_CONTEXT);

        expect(router.publications).toEqual([]);
    });

    it('answers no request outside a room', async () => {
        const router = createRouterDouble();
        installPlanningTopic(router.port);

        await router.route(planningRequest(), { ...MEMBER_CONTEXT, roomId: undefined, roomRef: undefined });

        expect(router.publications).toEqual([]);
    });

    it('answers no request whose room belongs to another application or workspace', async () => {
        const router = createRouterDouble();
        installPlanningTopic(router.port);

        await router.route(planningRequest(), { ...MEMBER_CONTEXT, roomRef: { ...REF, workspaceId: 'other-workspace' } });

        expect(router.publications).toEqual([]);
    });

    it('refuses a context it cannot decode and answers nothing', async () => {
        const router = createRouterDouble();
        installPlanningTopic(router.port);

        await expect(router.route(planningRequest({ context: { schema: 'relic-planning-ai-context-v1' } }), MEMBER_CONTEXT))
            .rejects.toThrow('Relic planning context');

        expect(router.publications).toEqual([]);
    });
});

function isPlanningReply(publication: RallarServerWsPublishInputDto): boolean {
    return publication.message.payload.typeId === RELIC_TYPES.aiPlanningReply;
}
