import {
    describe,
    expect,
    it
} from 'vitest';

import { BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES } from '../../shared-test/black-box-runner/browser/rallar-browser-runtime/messaging/black-box-rallar-delivery-error-message-prefixes.ts';
import { runBlackBox } from '../../shared-test/black-box-runner/run-black-box.ts';
import { ALM_PAGE_WAIT_RESPONSE_MARGIN_MS } from '../../shared-test/rallar-bb-test/alm/browser-adapter-alm-commands.ts';
import {
    createRallarBlackBoxRtcClient,
    createRallarBlackBoxRtcProvider
} from '../../shared-test/rallar-bb-test/black-box-runner-adapter.ts';
import type { RallarBlackBoxBrowserRallarRuntime } from '../../shared-test/rallar-bb-test/browser/browser-command-contracts.ts';
import { validateRallarBlackBoxTestCommand } from '../../shared-test/rallar-bb-test/control/validate-rallar-black-box-test-command.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '../../shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import {
    RALLAR_BLACK_BOX_TEST_COMMAND_KINDS,
    type RallarBlackBoxTestEvent,
    type RallarBlackBoxTestJsonValue,
    type RallarBlackBoxTestRecord,
    type RallarBlackBoxTestState
} from '../../shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '../../shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';
import { RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA } from '../../shared-test/rallar-bb-test/schema.ts';
import {
    formatJsonSchemaValidationErrors,
    isJsonRecordValue,
    validateJsonSchema
} from '../../shared-test/rallar-bb-test/schema/json-schema-validation.ts';

const ALM_COMMAND_KINDS = [
    'messages.send',
    'messages.observe',
    'messages.cancel',
    'messages.received',
    'messages.receipts',
    'messages.control',
    'messages.awaitReply',
    'messages.reply',
    'messages.subscribe',
    'messages.unsubscribe',
    'messages.subscriptions',
    'fault.inject',
    'storage.counters',
    'agent.reload'
] as const;

function sleepMs(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function recipeWithCommand(commandId: string, command: RallarBlackBoxTestRecord) {
    return {
        schemaVersion: 1,
        recipeId: 'alm-send',
        name: 'alm send',
        commands: [{ commandId, timeoutMs: 5_000, ...command }]
    };
}

/** No default budget: a reply wait's own `timeoutMs` is what the schema must require. */
function toReplyRecipe(command: RallarBlackBoxTestRecord): RallarBlackBoxTestRecord {
    return { schemaVersion: 1, recipeId: 'alm-reply', name: 'alm reply', commands: [{ commandId: 'reply-command', ...command }] };
}

interface AlmRuntimeCaptures {
    readonly sendMessage: RallarBlackBoxTestRecord[];
    readonly observeDelivery: RallarBlackBoxTestRecord[];
    readonly cancelDelivery: RallarBlackBoxTestRecord[];
    readonly readReceipts: RallarBlackBoxTestRecord[];
    readonly submitControl: RallarBlackBoxTestRecord[];
    readonly injectFault: RallarBlackBoxTestRecord[];
    readonly readStorageCounters: RallarBlackBoxTestRecord[];
    readonly awaitReply: RallarBlackBoxTestRecord[];
    readonly reply: RallarBlackBoxTestRecord[];
    readonly subscribeTopic: RallarBlackBoxTestRecord[];
    readonly unsubscribeTopic: RallarBlackBoxTestRecord[];
    readonly readTopicSubscriptions: RallarBlackBoxTestRecord[];
}

const RAW_CONTROL_COMMAND = {
    kind: 'messages.control',
    commandId: 'alm-raw-control',
    carrier: 'rtc',
    typeId: 'al.control.ack.v1',
    msgId: 'control-1',
    ackedMsgId: 'msg-1',
    toPeerId: 'origin-session'
} as const;

const CONTROL_SUBMISSION = {
    msgId: 'control-1',
    typeId: 'al.control.ack.v1',
    carrier: 'rtc',
    verdict: 'admitted',
    traceId: 'trace-acked-received'
};

const FAULT_ACTED_COUNTS = { drop: 1, delay: 0, rewrite: 0, 'not-ready': 0, backpressure: 0 };

const SEND_DIAGNOSTICS = {
    handleId: 'handle-1',
    msgId: 'msg-1',
    carrier: 'ws',
    status: 'accepted',
    reason: undefined,
    traceId: 'trace-send-1',
    corrId: 'corr-send-1'
};

const REJECTED_SEND_DIAGNOSTICS = {
    handleId: 'handle-rejected',
    msgId: 'msg-rejected',
    carrier: 'ws',
    status: 'rejected',
    reason: '$.payload: Payload exceeds 65536 bytes.',
    traceId: 'trace-rejected',
    corrId: 'msg-rejected'
};

const DELIVERY_OBSERVATION = {
    handleId: 'handle-1',
    state: 'acknowledged',
    submitted: true,
    enqueued: true,
    confirmedHopPeerIds: ['bob-session'],
    unconfirmedHopPeerIds: [],
    receiptMode: 'receiver',
    expectedRecipientPeerIds: ['bob-session', 'carol-session'],
    confirmedRecipientPeerIds: ['bob-session'],
    unconfirmedRecipientPeerIds: ['carol-session'],
    refusedRecipientPeerIds: [],
    outsideAudienceRecipientPeerIds: [],
    attempts: 2,
    attemptOutcomes: ['refused', 'sent'],
    attemptCarriers: ['rtc', 'ws'],
    attemptRefusalReasons: ['congested'],
    relayRejection: { relay: 'peer', peerId: 'relay-session', reason: 'resync-required' },
    reason: 'hop evidence retained'
};

const REPLY_OUTCOME = {
    handleId: 'handle-1',
    status: 'replied',
    state: 'acknowledged',
    corrId: 'msg-1',
    reply: {
        msgId: 'reply-1',
        replyToMsgId: 'msg-1',
        corrId: 'msg-1',
        senderId: 'bob-session',
        typeId: 'alm.conformance',
        traceId: 'trace-reply-1'
    }
};

const REPLY_SUBMISSION = {
    handleId: 'reply-handle-1',
    msgId: 'reply-1',
    replyToMsgId: 'msg-1',
    traceId: 'trace-reply-1',
    corrId: 'msg-1'
};

const TOPIC_SUBSCRIPTIONS = {
    connectionGenerationId: 'generation-2',
    subscriptions: [
        { subscriptionId: 't1', topicId: 'room.alm-conformance-granted', status: 'lapsed' },
        { subscriptionId: 't2', topicId: 'room.alm-conformance-granted', status: 'active' }
    ]
};

const STORAGE_COUNTS = {
    total: 7,
    byOwner: { 'al-admission': 3, 'al-work': 4 },
    byKind: { read: 3, 'work-write': 4 }
};

function createAlmRuntimeCaptures(): AlmRuntimeCaptures {
    return {
        sendMessage: [],
        observeDelivery: [],
        cancelDelivery: [],
        readReceipts: [],
        submitControl: [],
        injectFault: [],
        readStorageCounters: [],
        awaitReply: [],
        reply: [],
        subscribeTopic: [],
        unsubscribeTopic: [],
        readTopicSubscriptions: []
    };
}

function createAlmBrowserRuntimeFake(
    captures: AlmRuntimeCaptures
): RallarBlackBoxBrowserRallarRuntime {
    return {
        authenticate: async () => ({ authenticated: true }),
        connect: async () => ({ connected: true }),
        send: async () => ({ sent: true }),
        sendMessage: async (input) => {
            captures.sendMessage.push(input);
            return SEND_DIAGNOSTICS;
        },
        observeDelivery: async (input) => {
            captures.observeDelivery.push(input);
            return DELIVERY_OBSERVATION;
        },
        cancelDelivery: async (input) => {
            captures.cancelDelivery.push(input);
            return { ...DELIVERY_OBSERVATION, state: 'cancelled' };
        },
        readReceipts: async (input) => {
            captures.readReceipts.push(input);
            return DELIVERY_OBSERVATION;
        },
        submitControl: async (input) => {
            captures.submitControl.push(input);
            return CONTROL_SUBMISSION;
        },
        injectFault: async (input) => {
            captures.injectFault.push(input);
            return input.carrier === 'ws' || input.carrier === 'rtc' ? FAULT_ACTED_COUNTS : null;
        },
        readStorageCounters: async (input) => {
            captures.readStorageCounters.push(input);
            return STORAGE_COUNTS;
        },
        awaitReply: async (input) => {
            captures.awaitReply.push(input);
            return REPLY_OUTCOME;
        },
        reply: async (input) => {
            captures.reply.push(input);
            return REPLY_SUBMISSION;
        },
        subscribeTopic: async (input) => {
            captures.subscribeTopic.push(input);
            return { subscriptionId: input.subscriptionId, status: 'active' };
        },
        unsubscribeTopic: async (input) => {
            captures.unsubscribeTopic.push(input);
            return { subscriptionId: input.subscriptionId, status: 'lapsed' };
        },
        readTopicSubscriptions: async (input) => {
            captures.readTopicSubscriptions.push(input);
            return TOPIC_SUBSCRIPTIONS;
        },
        readAlmUsage: async () => undefined,
        readCongestionCounters: async () => undefined,
        readRtcPaths: async () => undefined,
        waitForRoom: async () => {
            throw new Error('This ALM command test does not exercise room readiness.');
        },
        refreshRoom: async () => undefined,
        close: async () => ({ closed: true }),
        health: async () => ({ connected: true })
    };
}

function topicsOf(state: RallarBlackBoxTestState): readonly string[] {
    return state.events.map((event: RallarBlackBoxTestEvent) => event.topic);
}

/** Inbound messages of another type, one every 100 ms for `durationMs`. */
async function sendOtherTypeMessages(
    runtime: ReturnType<typeof createDefaultRallarBlackBoxBrowserTestRuntime>,
    durationMs: number
): Promise<void> {
    for (let index = 0; index * 100 < durationMs; index++) {
        await sleepMs(100);
        runtime.receiveRallarBrowserEvent(inboundMessageEvent(`msg-other-${index}`, 'alm.other'));
    }
}

function inboundMessageEvent(msgId: string, typeId = 'alm.conformance', traceId = 'trace-inbound-1') {
    return {
        kind: 'message',
        topic: 'rallar.browser.ws.message',
        connection: 'aliceRtc',
        transport: 'ws',
        typeId,
        data: {
            msgId,
            typeId,
            topicId: 'alm.topic',
            transport: 'ws',
            payload: { n: 1 },
            traceId,
            corrId: msgId
        }
    } as const;
}

describe('ALM recipe commands', () => {
    it('registers every ALM command kind', () => {
        for (const kind of ALM_COMMAND_KINDS) {
            expect(RALLAR_BLACK_BOX_TEST_COMMAND_KINDS).toContain(kind);
        }
    });

    it('accepts a valid messages.send and rejects a send without a carrier', () => {
        const valid = validateJsonSchema(
            RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA,
            recipeWithCommand('send-1', {
                kind: 'messages.send',
                carrier: 'ws',
                typeId: 'alm.conformance',
                payload: { n: 1 },
                handleId: 'h-1'
            })
        );
        expect(valid.ok, valid.ok ? undefined : formatJsonSchemaValidationErrors(valid.errors)).toBe(true);

        const invalid = validateJsonSchema(
            RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA,
            recipeWithCommand('send-2', {
                kind: 'messages.send',
                typeId: 'x',
                payload: {}
            })
        );
        expect(invalid.ok).toBe(false);
        if (!invalid.ok) {
            expect(formatJsonSchemaValidationErrors(invalid.errors)).toContain('carrier');
        }
    });

    it('takes a messages.send lifetime from 1 ms, as the page does', () => {
        const command = { kind: 'messages.send', carrier: 'ws', typeId: 'alm.conformance', payload: {} };
        const isTaken = (ttlMs: number): readonly boolean[] => [
            validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send-1', { ...command, ttlMs })).ok,
            validateRallarBlackBoxTestCommand({ ...command, commandId: 'send-1', ttlMs }).ok
        ];

        expect(isTaken(1)).toEqual([true, true]);
        expect(isTaken(0)).toEqual([false, false]);
    });

    it('rejects the supersedence key and a literal peer id, which no recipe knows when it is written', () => {
        for (const field of ['key', 'toPeerId']) {
            const schemaResult = validateJsonSchema(
                RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA,
                recipeWithCommand(`send-${field}`, {
                    kind: 'messages.send',
                    carrier: 'ws',
                    typeId: 'alm.conformance',
                    payload: { n: 1 },
                    [field]: 'unsupported'
                })
            );
            expect(schemaResult.ok, field).toBe(false);
            if (!schemaResult.ok) {
                expect(formatJsonSchemaValidationErrors(schemaResult.errors)).toContain(field);
            }

            const controlResult = validateRallarBlackBoxTestCommand({
                kind: 'messages.send',
                commandId: `send-${field}`,
                carrier: 'ws',
                typeId: 'alm.conformance',
                payload: { n: 1 },
                [field]: 'unsupported'
            });
            expect(controlResult.ok, field).toBe(false);
            if (!controlResult.ok) {
                expect(controlResult.error).toBe(`messages.send has unsupported field: ${field}.`);
            }
        }
    });

    it('accepts a lane role on messages.send, and refuses an unknown role and a role beside a replay (C11)', () => {
        const send = {
            kind: 'messages.send',
            commandId: 'send-to-peer',
            carrier: 'rtc',
            typeId: 'alm.conformance',
            payload: { n: 1 }
        };
        for (const toPeer of ['server', 'receiver']) {
            const schemaResult = validateJsonSchema(
                RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA,
                recipeWithCommand(`send-${toPeer}`, { ...send, toPeer })
            );
            expect(schemaResult.ok, toPeer).toBe(true);
            expect(validateRallarBlackBoxTestCommand({ ...send, toPeer }).ok, toPeer).toBe(true);
        }

        const unknownRole = validateJsonSchema(
            RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA,
            recipeWithCommand('send-recipient-b', { ...send, toPeer: 'recipient-b' })
        );
        expect(unknownRole.ok).toBe(false);
        if (!unknownRole.ok) {
            expect(formatJsonSchemaValidationErrors(unknownRole.errors))
                .toContain('toPeer: Expected one of "server", "receiver".');
        }
        const refusedRole = validateRallarBlackBoxTestCommand({ ...send, toPeer: 'recipient-b' });
        expect(refusedRole.ok).toBe(false);
        if (!refusedRole.ok) {
            expect(refusedRole.messages).toEqual([
                'messages.send.toPeer must be one of server, receiver.'
            ]);
        }
        const replay = validateRallarBlackBoxTestCommand({
            kind: 'messages.send',
            commandId: 'send-replay-to-peer',
            replayOnCarrier: { handleId: 'h-1', carrier: 'ws' },
            toPeer: 'receiver'
        });
        expect(replay.ok).toBe(false);
        if (!replay.ok) {
            expect(replay.messages).toEqual([
                'messages.send.toPeer is not allowed on a replay; a replay names only connection and replayOnCarrier.'
            ]);
        }
    });

    it('accepts a principal audience and a fixed audience by lane role on messages.send, and refuses a client all', () => {
        const send = {
            kind: 'messages.send',
            commandId: 'send-audience',
            carrier: 'ws',
            typeId: 'alm.conformance',
            payload: { n: 1 }
        };
        const accepted = [
            { ...send, scope: 'principal', principalId: '{auth.clientId}' },
            { ...send, recipientPeers: ['receiver'] },
            { ...send, recipientPeers: ['receiver', 'recipient-b'] },
            { ...send, recipientPrincipalIds: ['{principal:receiver}'] },
            { ...send, scope: 'world' }
        ];
        for (const command of accepted) {
            expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send', command)).ok)
                .toBe(true);
            expect(validateRallarBlackBoxTestCommand(command).ok).toBe(true);
        }

        const refused = validateJsonSchema(
            RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA,
            recipeWithCommand('send-all', { ...send, scope: 'all', recipientPeers: ['sibling'] })
        );
        expect(refused.ok).toBe(false);
        if (!refused.ok) {
            expect(formatJsonSchemaValidationErrors(refused.errors)).toContain(
                'scope: Expected one of "room", "world", "principal".'
            );
            expect(formatJsonSchemaValidationErrors(refused.errors)).toContain(
                'recipientPeers[0]: Expected one of "receiver", "recipient-b".'
            );
        }
        const control = validateRallarBlackBoxTestCommand({ ...send, scope: 'all', recipientPeers: ['sibling'] });
        expect(control.ok).toBe(false);
        if (!control.ok) {
            expect(control.messages).toEqual([
                'messages.send.scope must be one of room, world, principal.',
                'messages.send.recipientPeers must list one or two of receiver, recipient-b, each once.'
            ]);
        }
        const oversized = { ...send, recipientPeers: ['receiver', 'recipient-b', 'receiver'], recipientPrincipalIds: [] };
        const oversizedSchema = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send-lists', oversized));
        expect(oversizedSchema.ok).toBe(false);
        if (!oversizedSchema.ok) {
            expect(formatJsonSchemaValidationErrors(oversizedSchema.errors)).toContain('recipientPeers: Expected at most 2 item(s).');
            expect(formatJsonSchemaValidationErrors(oversizedSchema.errors)).toContain(
                'recipientPrincipalIds: Expected at least 1 item(s).'
            );
        }
        const oversizedControl = validateRallarBlackBoxTestCommand(oversized);
        expect(oversizedControl.ok).toBe(false);
        if (!oversizedControl.ok) {
            expect(oversizedControl.messages).toEqual([
                'messages.send.recipientPeers must list one or two of receiver, recipient-b, each once.',
                'messages.send.recipientPrincipalIds must list 1–256 distinct principal ids.'
            ]);
        }
        const tooMany = { ...send, recipientPrincipalIds: Array.from({ length: 257 }, (_, index) => `principal-${index}`) };
        const tooManySchema = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send-many', tooMany));
        expect(tooManySchema.ok).toBe(false);
        if (!tooManySchema.ok) {
            expect(formatJsonSchemaValidationErrors(tooManySchema.errors)).toContain(
                'recipientPrincipalIds: Expected at most 256 item(s).'
            );
        }
        for (const command of [tooMany, { ...send, recipientPrincipalIds: ['bob', 'bob'] }]) {
            const control = validateRallarBlackBoxTestCommand(command);
            expect(control.ok).toBe(false);
            if (!control.ok) {
                expect(control.messages).toEqual(['messages.send.recipientPrincipalIds must list 1–256 distinct principal ids.']);
            }
        }
        const atBound = { ...send, recipientPrincipalIds: Array.from({ length: 256 }, (_, index) => `principal-${index}`) };
        expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send-bound', atBound)).ok).toBe(true);
        expect(validateRallarBlackBoxTestCommand(atBound).ok).toBe(true);
    });

    it('accepts an exclusive claim on a named resource on messages.send, and refuses an unknown ownership and a claim beside a replay', () => {
        const send = {
            kind: 'messages.send',
            commandId: 'send-claim',
            carrier: 'ws',
            typeId: 'alm.conformance',
            payload: { n: 1 }
        };
        const accepted = [
            { ...send, ownership: 'exclusive', resourceId: 'claim-ws-claim-first-wins' },
            { ...send, ownership: 'shared' },
            { ...send, resourceId: 'resource-1' }
        ];
        for (const command of accepted) {
            expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send', command)).ok)
                .toBe(true);
            expect(validateRallarBlackBoxTestCommand(command)).toEqual({ ok: true });
        }

        const refused = validateJsonSchema(
            RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA,
            recipeWithCommand('send-queue', { ...send, ownership: 'queue', resourceId: 7 })
        );
        expect(refused.ok).toBe(false);
        if (!refused.ok) {
            expect(formatJsonSchemaValidationErrors(refused.errors)).toContain(
                'ownership: Expected one of "shared", "exclusive".'
            );
        }
        const control = validateRallarBlackBoxTestCommand({ ...send, ownership: 'queue', resourceId: 7 });
        expect(control.ok).toBe(false);
        if (!control.ok) {
            expect(control.messages).toEqual([
                'messages.send.resourceId must be a string.',
                'messages.send.ownership must be one of shared, exclusive.'
            ]);
        }
        const replay = validateRallarBlackBoxTestCommand({
            kind: 'messages.send',
            commandId: 'send-replay-claim',
            replayOnCarrier: { handleId: 'h-1', carrier: 'ws' },
            ownership: 'exclusive',
            resourceId: 'resource-1'
        });
        expect(replay.ok).toBe(false);
        if (!replay.ok) {
            expect(replay.messages).toEqual(
                ['ownership', 'resourceId'].map((field) =>
                    `messages.send.${field} is not allowed on a replay; a replay names only connection and replayOnCarrier.`
                )
            );
        }
    });

    it('accepts a messages.send replay onto one carrier and refuses an unknown replay carrier', () => {
        const replay = (carrier: string) => ({
            kind: 'messages.send',
            commandId: `send-replay-${carrier}`,
            connection: 'aliceRtc',
            timeoutMs: 1_000,
            replayOnCarrier: { handleId: 'h1', carrier }
        });

        const valid = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send-replay-ws', replay('ws')));
        expect(valid.ok, valid.ok ? undefined : formatJsonSchemaValidationErrors(valid.errors)).toBe(true);
        expect(validateRallarBlackBoxTestCommand(replay('ws')).ok).toBe(true);

        const invalid = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send-replay-x', replay('x')));
        expect(invalid.ok).toBe(false);
        const refused = validateRallarBlackBoxTestCommand(replay('x'));
        expect(refused.ok).toBe(false);
        if (!refused.ok) {
            expect(refused.error).toBe('messages.send.replayOnCarrier.carrier must be one of ws, rtc.');
        }
        const unnamed = validateRallarBlackBoxTestCommand({ ...replay('ws'), replayOnCarrier: { carrier: 'ws' } });
        expect(unnamed.ok).toBe(false);
    });

    it('refuses every ordinary send field beside a replay, naming each, and still requires them of an ordinary send', () => {
        const replay = {
            kind: 'messages.send',
            commandId: 'send-replay-with-fields',
            carrier: 'rtc',
            typeId: 'alm.conformance',
            payload: { n: 1 },
            ack: 'receiver',
            handleId: 'h2',
            replayOnCarrier: { handleId: 'h1', carrier: 'ws' }
        };

        const refused = validateRallarBlackBoxTestCommand(replay);
        expect(refused.ok).toBe(false);
        if (!refused.ok) {
            expect(refused.messages).toEqual(
                ['carrier', 'typeId', 'payload', 'ack', 'handleId'].map((field) =>
                    `messages.send.${field} is not allowed on a replay; a replay names only connection and replayOnCarrier.`
                )
            );
        }
        const ordinary = validateRallarBlackBoxTestCommand({ kind: 'messages.send', commandId: 'send-bare', connection: 'c' });
        expect(ordinary.ok).toBe(false);
        if (!ordinary.ok) {
            expect(ordinary.messages).toEqual(['carrier', 'typeId', 'payload'].map((field) => `messages.send.${field} is required.`));
        }
        const schemaResult = validateJsonSchema(
            RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA,
            recipeWithCommand('send-bare', { kind: 'messages.send', connection: 'c' })
        );
        expect(schemaResult.ok).toBe(false);
        if (!schemaResult.ok) {
            expect(formatJsonSchemaValidationErrors(schemaResult.errors)).toContain(
                'messages.send requires carrier, unless it is a replay naming replayOnCarrier.'
            );
        }
    });

    it('accepts a snapshot floor in either form and refuses a floor naming both, neither, or a non-positive integer', () => {
        const send = (minSnapshotVersion: RallarBlackBoxTestJsonValue) => ({
            kind: 'messages.send',
            commandId: 'send-floor',
            carrier: 'rtc',
            typeId: 'alm.conformance',
            payload: { n: 1 },
            minSnapshotVersion
        });
        for (const floor of [{ absolute: 999_999 }, { aboveCurrentBy: 1 }]) {
            const schemaResult = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send-floor', send(floor)));
            expect(schemaResult.ok, schemaResult.ok ? undefined : formatJsonSchemaValidationErrors(schemaResult.errors)).toBe(true);
            expect(validateRallarBlackBoxTestCommand(send(floor)).ok).toBe(true);
        }
        const path = 'messages.send.minSnapshotVersion';
        for (
            const [floor, message] of [
                [{ absolute: 1, aboveCurrentBy: 1 }, `${path} must name exactly one of absolute, aboveCurrentBy.`],
                [{}, `${path} must name exactly one of absolute, aboveCurrentBy.`],
                [{ absolute: 0 }, `${path}.absolute must be >= 1.`],
                [{ aboveCurrentBy: 1.5 }, `${path}.aboveCurrentBy must be an integer.`],
                [{ below: 1 }, `${path} has unsupported field: below.`],
                [3, `${path} must be an object.`]
            ] as const
        ) {
            expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send-floor', send(floor))).ok, JSON.stringify(floor))
                .toBe(false);
            const refused = validateRallarBlackBoxTestCommand(send(floor));
            expect(refused.ok, JSON.stringify(floor)).toBe(false);
            if (!refused.ok) {
                expect(refused.messages).toContain(message);
            }
        }
    });

    it('refuses a snapshot floor on a replay', () => {
        const refused = validateRallarBlackBoxTestCommand({
            kind: 'messages.send',
            commandId: 'send-replay-with-floor',
            minSnapshotVersion: { aboveCurrentBy: 1 },
            replayOnCarrier: { handleId: 'h1', carrier: 'ws' }
        });
        expect(refused.ok).toBe(false);
        if (!refused.ok) {
            expect(refused.messages).toEqual([
                'messages.send.minSnapshotVersion is not allowed on a replay; a replay names only connection and replayOnCarrier.'
            ]);
        }
    });

    it('accepts a QoS ack algorithm request and refuses one naming anything else', () => {
        const send = (qos: RallarBlackBoxTestJsonValue) => ({
            kind: 'messages.send',
            commandId: 'send-qos',
            carrier: 'rtc',
            typeId: 'alm.conformance',
            payload: { n: 1 },
            ack: 'receiver',
            qos
        });
        for (const algo of ['none', 'hop', 'subtree', 'receiver']) {
            const schemaResult = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send-qos', send({ ack: { algo } })));
            expect(schemaResult.ok, schemaResult.ok ? undefined : formatJsonSchemaValidationErrors(schemaResult.errors)).toBe(true);
            expect(validateRallarBlackBoxTestCommand(send({ ack: { algo } })).ok).toBe(true);
        }
        const path = 'messages.send.qos';
        for (
            const [qos, message] of [
                [{ ack: { algo: 'everyone' } }, `${path}.ack.algo must be one of none, hop, subtree, receiver.`],
                [{ ack: {} }, `${path}.ack.algo is required.`],
                [{}, `${path}.ack is required.`],
                [{ ack: { algo: 'hop' }, retry: { algo: 'none' } }, `${path} has unsupported field: retry.`],
                ['hop', `${path} must be an object.`]
            ] as const
        ) {
            expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send-qos', send(qos))).ok, JSON.stringify(qos))
                .toBe(false);
            const refused = validateRallarBlackBoxTestCommand(send(qos));
            expect(refused.ok, JSON.stringify(qos)).toBe(false);
            if (!refused.ok) {
                expect(refused.messages).toContain(message);
            }
        }
    });

    it('refuses a QoS request on a replay', () => {
        const refused = validateRallarBlackBoxTestCommand({
            kind: 'messages.send',
            commandId: 'send-replay-with-qos',
            qos: { ack: { algo: 'hop' } },
            replayOnCarrier: { handleId: 'h1', carrier: 'ws' }
        });
        expect(refused.ok).toBe(false);
        if (!refused.ok) {
            expect(refused.messages).toEqual([
                'messages.send.qos is not allowed on a replay; a replay names only connection and replayOnCarrier.'
            ]);
        }
    });

    it('accepts a repair budget of at least one and refuses zero, a fraction and a string', () => {
        const send = (maxRepairs: RallarBlackBoxTestJsonValue) => ({
            kind: 'messages.send',
            commandId: 'send-max-repairs',
            carrier: 'rtc',
            typeId: 'alm.conformance',
            payload: { n: 1 },
            maxRepairs
        });
        const schemaResult = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send-max-repairs', send(1)));
        expect(schemaResult.ok, schemaResult.ok ? undefined : formatJsonSchemaValidationErrors(schemaResult.errors)).toBe(true);
        expect(validateRallarBlackBoxTestCommand(send(1)).ok).toBe(true);
        const path = 'messages.send.maxRepairs';
        for (
            const [maxRepairs, message] of [
                [0, `${path} must be >= 1.`],
                [1.5, `${path} must be an integer.`],
                ['1', `${path} must be an integer.`]
            ] as const
        ) {
            const refusedBySchema = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send-max-repairs', send(maxRepairs)));
            expect(refusedBySchema.ok, JSON.stringify(maxRepairs)).toBe(false);
            if (!refusedBySchema.ok) {
                expect(formatJsonSchemaValidationErrors(refusedBySchema.errors)).toContain('maxRepairs');
            }
            const refused = validateRallarBlackBoxTestCommand(send(maxRepairs));
            expect(refused.ok, JSON.stringify(maxRepairs)).toBe(false);
            if (!refused.ok) {
                expect(refused.messages).toContain(message);
            }
        }
    });

    it('accepts a string supersedence key and refuses a number', () => {
        const send = (supersedenceKey: RallarBlackBoxTestJsonValue) => ({
            kind: 'messages.send',
            commandId: 'send-supersedence-key',
            carrier: 'rtc',
            typeId: 'alm.conformance',
            payload: { n: 1 },
            supersedenceKey
        });
        const schemaResult = validateJsonSchema(
            RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA,
            recipeWithCommand('send-supersedence-key', send('cursor'))
        );
        expect(schemaResult.ok, schemaResult.ok ? undefined : formatJsonSchemaValidationErrors(schemaResult.errors)).toBe(true);
        expect(validateRallarBlackBoxTestCommand(send('cursor')).ok).toBe(true);
        const refusedBySchema = validateJsonSchema(
            RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA,
            recipeWithCommand('send-supersedence-key', send(7))
        );
        expect(refusedBySchema.ok).toBe(false);
        if (!refusedBySchema.ok) {
            expect(formatJsonSchemaValidationErrors(refusedBySchema.errors)).toContain('supersedenceKey');
        }
        const refused = validateRallarBlackBoxTestCommand(send(7));
        expect(refused.ok).toBe(false);
        if (!refused.ok) {
            expect(refused.messages.join('\n')).toContain('messages.send.supersedenceKey');
        }
    });

    it('accepts a live channel\'s purpose and publication and refuses an unknown purpose or a policy the product refuses', () => {
        const publication = { cadenceMs: 500, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } };
        const send = (fields: RallarBlackBoxTestRecord) => ({
            kind: 'messages.send',
            commandId: 'send-live',
            carrier: 'rtc',
            typeId: 'alm.conformance',
            payload: { n: 1 },
            resourceId: 'pose-1',
            ...fields
        });
        const live = send({ purpose: 'live', publication });
        const schemaResult = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send-live', live));
        expect(schemaResult.ok, schemaResult.ok ? undefined : formatJsonSchemaValidationErrors(schemaResult.errors)).toBe(true);
        expect(validateRallarBlackBoxTestCommand(live).ok).toBe(true);
        for (
            const [fields, message] of [
                [{ purpose: 'stream' }, 'messages.send.purpose must be one of command, notification, live.'],
                [
                    { purpose: 'live', publication: { ...publication, cadenceMs: 0 } },
                    'messages.send.publication.cadenceMs: Expected a safe integer from 1 to 60000.'
                ],
                [
                    { purpose: 'live', publication: { ...publication, drain: { messages: 65, bytes: 65_536 } } },
                    'messages.send.publication.drain.messages: Expected a safe integer from 1 to 64.'
                ],
                [{ purpose: 'live', publication: 'fast' }, 'messages.send.publication: Expected a publication policy object.']
            ] as const
        ) {
            expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send-live', send(fields))).ok, message)
                .toBe(false);
            const refused = validateRallarBlackBoxTestCommand(send(fields));
            expect(refused.ok, message).toBe(false);
            if (!refused.ok) {
                expect(refused.messages).toContain(message);
            }
        }
    });

    it('accepts a raw messages.control and refuses a typeId outside the control vocabulary or a fallback carrier', () => {
        const valid = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('raw-control', RAW_CONTROL_COMMAND));
        expect(valid.ok, formatJsonSchemaValidationErrors(valid.errors)).toBe(true);
        expect(validateRallarBlackBoxTestCommand(RAW_CONTROL_COMMAND).ok).toBe(true);

        const userTypeId = validateRallarBlackBoxTestCommand({ ...RAW_CONTROL_COMMAND, typeId: 'alm.conformance' });
        expect(userTypeId.ok).toBe(false);
        if (!userTypeId.ok) {
            expect(userTypeId.error).toBe('messages.control.typeId must name an al.control.* id.');
        }
        const fallback = { ...RAW_CONTROL_COMMAND, carrier: 'rtc-with-ws-fallback' };
        expect(validateRallarBlackBoxTestCommand(fallback).ok).toBe(false);
        expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('raw-control-fallback', fallback)).ok)
            .toBe(false);
        expect(validateRallarBlackBoxTestCommand({ ...RAW_CONTROL_COMMAND, toPeerId: undefined }).ok).toBe(false);
        expect(validateRallarBlackBoxTestCommand({ ...RAW_CONTROL_COMMAND, msgId: undefined }).ok).toBe(false);
    });

    it('accepts a raw messages.control that names the recipient it speaks for, and refuses one that is not a string', () => {
        const stated = { ...RAW_CONTROL_COMMAND, logicalRecipientPeerId: 'recipient-b-session' };
        const valid = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('raw-control-recipient', stated));
        expect(valid.ok, formatJsonSchemaValidationErrors(valid.errors)).toBe(true);
        expect(validateRallarBlackBoxTestCommand(stated).ok).toBe(true);

        const refused = { ...RAW_CONTROL_COMMAND, logicalRecipientPeerId: 7 };
        const result = validateRallarBlackBoxTestCommand(refused);
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error).toBe('messages.control.logicalRecipientPeerId must be a string.');
        }
        expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('raw-control-recipient-7', refused)).ok)
            .toBe(false);
    });

    it('accepts a reply wait and a reply, and refuses a wait without its budget and a reply without its arrival or payload', () => {
        const accepted = [
            { kind: 'messages.awaitReply', connection: 'alice', handleId: 'h-1', timeoutMs: 1_750 },
            { kind: 'messages.reply', connection: 'bob', typeId: 'alm.conformance', index: 1, payload: { ok: true }, handleId: 'reply-1' }
        ];
        for (const command of accepted) {
            const schema = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, toReplyRecipe(command));
            expect(schema.ok, schema.ok ? command.kind : formatJsonSchemaValidationErrors(schema.errors)).toBe(true);
            expect(validateRallarBlackBoxTestCommand({ commandId: 'reply-command', ...command }), command.kind).toEqual({ ok: true });
        }

        const refused = [
            { command: { kind: 'messages.awaitReply', handleId: 'h-1' }, field: 'timeoutMs' },
            { command: { kind: 'messages.awaitReply', timeoutMs: 1_750 }, field: 'handleId' },
            { command: { kind: 'messages.awaitReply', handleId: 'h-1', timeoutMs: 1_750, state: ['acknowledged'] }, field: 'state' },
            { command: { kind: 'messages.reply', typeId: 'alm.conformance', index: 0, payload: 1, handleId: 'r' }, field: 'index' },
            { command: { kind: 'messages.reply', typeId: 'alm.conformance', index: 1.5, payload: 1, handleId: 'r' }, field: 'index' },
            { command: { kind: 'messages.reply', typeId: 'alm.conformance', index: 1, handleId: 'r' }, field: 'payload' },
            { command: { kind: 'messages.reply', index: 1, payload: 1, handleId: 'r' }, field: 'typeId' },
            { command: { kind: 'messages.reply', typeId: 'alm.conformance', index: 1, payload: 1 }, field: 'handleId' }
        ];
        for (const { command, field } of refused) {
            const schema = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, toReplyRecipe(command));
            const control = validateRallarBlackBoxTestCommand({ commandId: 'reply-command', ...command });
            expect(schema.ok, `${command.kind} without a valid ${field}`).toBe(false);
            expect(control.ok, `${command.kind} without a valid ${field}`).toBe(false);
            expect(control.ok ? '' : control.error, command.kind).toContain(field);
        }
    });

    it('messages.subscribe, messages.unsubscribe and messages.subscriptions validate and refuse an unknown field', () => {
        const accepted = [
            { kind: 'messages.subscribe', connection: 'bob', subscriptionId: 't1' },
            { kind: 'messages.unsubscribe', subscriptionId: 't1' },
            { kind: 'messages.subscriptions', connection: 'bob' },
            { kind: 'messages.subscriptions' }
        ];
        for (const command of accepted) {
            const schema = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, toReplyRecipe(command));
            expect(schema.ok, schema.ok ? command.kind : formatJsonSchemaValidationErrors(schema.errors)).toBe(true);
            expect(validateRallarBlackBoxTestCommand({ commandId: 'subscription-command', ...command }), command.kind)
                .toEqual({ ok: true });
        }

        const refused = [
            { command: { kind: 'messages.subscribe' }, field: 'subscriptionId' },
            { command: { kind: 'messages.subscribe', subscriptionId: 7 }, field: 'subscriptionId' },
            { command: { kind: 'messages.unsubscribe', subscriptionId: 't1', topicId: 'room.x' }, field: 'topicId' },
            { command: { kind: 'messages.subscriptions', subscriptionId: 't1' }, field: 'subscriptionId' }
        ];
        for (const { command, field } of refused) {
            const schema = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, toReplyRecipe(command));
            const control = validateRallarBlackBoxTestCommand({ commandId: 'subscription-command', ...command });
            expect(schema.ok, `${command.kind} with ${field}`).toBe(false);
            expect(control.ok ? '' : control.error, `${command.kind} with ${field}`).toContain(field);
        }
    });

    it('fault.inject product-socket accepts close, reopen, receive-all and a text to withhold only', () => {
        for (const action of ['close', 'reopen', 'receive-all', { withholdReceived: 'lost-1' }]) {
            const command = { kind: 'fault.inject', faultId: 'drop-socket', carrier: 'product-socket', action };
            const schema = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, toReplyRecipe(command));
            expect(schema.ok, schema.ok ? JSON.stringify(action) : formatJsonSchemaValidationErrors(schema.errors)).toBe(true);
            expect(validateRallarBlackBoxTestCommand({ commandId: 'socket-fault', ...command }), JSON.stringify(action))
                .toEqual({ ok: true });
        }

        const base = { kind: 'fault.inject', faultId: 'drop-socket', carrier: 'product-socket' };
        const refused = [
            { command: { ...base, action: 'drop' }, field: 'action' },
            { command: { ...base, action: { withholdReceived: '' } }, field: 'action' },
            { command: { ...base, action: { withholdReceived: 'lost-1', count: 1 } }, field: 'action' },
            { command: base, field: 'action' },
            { command: { ...base, action: 'close', match: {} }, field: 'match' },
            { command: { ...base, action: 'close', remaining: 1 }, field: 'remaining' }
        ];
        for (const { command, field } of refused) {
            const schema = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, toReplyRecipe(command));
            const control = validateRallarBlackBoxTestCommand({ commandId: 'socket-fault', ...command });
            expect(schema.ok, `product-socket with ${field}`).toBe(false);
            expect(control.ok ? '' : control.error, `product-socket with ${field}`).toContain(field);
        }
        const transport = { kind: 'fault.inject', faultId: 'drop-ack', carrier: 'ws', match: {}, action: 'drop' };
        const control = validateRallarBlackBoxTestCommand({ commandId: 'transport-fault', ...transport });
        expect(control.ok ? '' : control.error, 'a transport fault still names remaining').toContain('remaining');
    });

    it('rejects a control-protocol messages.send without a carrier', () => {
        const result = validateRallarBlackBoxTestCommand({
            kind: 'messages.send',
            commandId: 'send-3',
            typeId: 'x',
            payload: {}
        });
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error).toContain('carrier');
        }
    });
});

describe('ALM browser adapter execution', () => {
    it('sends a typed message and observes its delivery through the page runtime', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(captures)
        });
        await runtime.run({
            kind: 'configure',
            commandId: 'alm-configure',
            config: { defaults: { connection: 'aliceRtc' } }
        });

        const sent = await runtime.run({
            kind: 'messages.send',
            commandId: 'alm-send',
            carrier: 'ws',
            typeId: 'alm.conformance',
            payload: { n: 1 },
            handleId: 'handle-1'
        });
        const observed = await runtime.run({
            kind: 'messages.observe',
            commandId: 'alm-observe',
            handleId: 'handle-1',
            state: ['acknowledged'],
            timeoutMs: 2_500
        });

        expect(sent.ok, sent.error?.message).toBe(true);
        expect(sent.value).toEqual({
            handleId: 'handle-1',
            msgId: 'msg-1',
            carrier: 'ws',
            status: 'accepted',
            traceId: 'trace-send-1',
            corrId: 'corr-send-1'
        });
        expect(observed.ok, observed.error?.message).toBe(true);
        expect(observed.value).toEqual({
            handleId: 'handle-1',
            state: 'acknowledged',
            submitted: true,
            enqueued: true,
            confirmedHopPeerIds: ['bob-session'],
            unconfirmedHopPeerIds: [],
            receiptMode: 'receiver',
            expectedRecipientPeerIds: ['bob-session', 'carol-session'],
            confirmedRecipientPeerIds: ['bob-session'],
            unconfirmedRecipientPeerIds: ['carol-session'],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            attempts: 2,
            attemptOutcomes: ['refused', 'sent'],
            attemptCarriers: ['rtc', 'ws'],
            attemptRefusalReasons: ['congested'],
            relayRejection: { relay: 'peer', peerId: 'relay-session', reason: 'resync-required' },
            reason: 'hop evidence retained'
        });
        expect(topicsOf(runtime.state())).toEqual(
            expect.arrayContaining(['rallar.bb.messages.sent', 'rallar.bb.messages.observed'])
        );
    });

    it('reads a trusted server\'s refusal before admission from a delivery observation (S3c-i C3)', async () => {
        const rejection = { relay: 'trusted-server', reason: 'unauthorized' } as const;
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: {
                ...createAlmBrowserRuntimeFake(createAlmRuntimeCaptures()),
                observeDelivery: async () => ({
                    ...DELIVERY_OBSERVATION,
                    state: 'rejected',
                    relayRejection: rejection
                })
            }
        });

        const observed = await runtime.run({
            kind: 'messages.observe',
            commandId: 'alm-observe-server-refusal',
            handleId: 'handle-1',
            state: ['rejected'],
            timeoutMs: 2_500
        });

        expect(observed.ok, observed.error?.message).toBe(true);
        expect(observed.value).toMatchObject({ state: 'rejected', relayRejection: rejection });
    });

    it.each([
        { relay: 'trusted-server', reason: 'membership-fenced' } as const,
        { relay: 'peer', peerId: 'relay-session', reason: 'membership-fenced' } as const,
        { relay: 'trusted-server', reason: 'no-leader' } as const,
        { relay: 'trusted-server', reason: 'held-by-other' } as const,
        { relay: 'trusted-server', reason: 'unsupported' } as const
    ])('reads a $relay $reason refusal from a delivery observation, on its failure and its evidence', async (rejection) => {
        const failure = { kind: 'relay-rejected', rejection } as const;
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: {
                ...createAlmBrowserRuntimeFake(createAlmRuntimeCaptures()),
                observeDelivery: async () => ({
                    ...DELIVERY_OBSERVATION,
                    state: 'rejected',
                    failure,
                    relayRejection: rejection
                })
            }
        });

        const observed = await runtime.run({
            kind: 'messages.observe',
            commandId: 'alm-observe-fenced-refusal',
            handleId: 'handle-1',
            state: ['rejected'],
            timeoutMs: 2_500
        });

        expect(observed.ok, observed.error?.message).toBe(true);
        expect(observed.value).toMatchObject({ state: 'rejected', failure, relayRejection: rejection });
    });

    it('reads the hand-over to the fallback carrier from a delivery observation (D56)', async () => {
        const carrierFallback = {
            from: 'rtc',
            to: 'ws',
            reason: 'not-ready',
            atMs: 5,
            detail: 'three not-ready'
        } as const;
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: {
                ...createAlmBrowserRuntimeFake(createAlmRuntimeCaptures()),
                observeDelivery: async () => ({ ...DELIVERY_OBSERVATION, carrierFallback })
            }
        });

        const observed = await runtime.run({
            kind: 'messages.observe',
            commandId: 'alm-observe-hand-over',
            handleId: 'handle-1',
            state: ['acknowledged'],
            timeoutMs: 2_500
        });

        expect(observed.ok, observed.error?.message).toBe(true);
        expect(observed.value).toMatchObject({ carrierFallback });
    });

    it('reads a replay send as the replayed handle and its carrier verdict, and refuses an unknown verdict', async () => {
        const replayed = { handleId: 'handle-1', msgId: 'msg-1', carrier: 'ws', verdict: 'admitted' };
        const captures = createAlmRuntimeCaptures();
        const replayCommand = {
            kind: 'messages.send',
            commandId: 'alm-replay',
            connection: 'aliceRtc',
            replayOnCarrier: { handleId: 'handle-1', carrier: 'ws' }
        } as const;
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: {
                ...createAlmBrowserRuntimeFake(captures),
                sendMessage: async (input) => {
                    captures.sendMessage.push(input);
                    return replayed;
                }
            }
        });

        const result = await runtime.run(replayCommand);

        expect(result.ok, result.error?.message).toBe(true);
        expect(result.value).toEqual(replayed);
        expect(captures.sendMessage[0]).toMatchObject({ replayOnCarrier: { handleId: 'handle-1', carrier: 'ws' } });
        expect(captures.sendMessage[0]).not.toHaveProperty('handleId');

        const refusing = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: {
                ...createAlmBrowserRuntimeFake(createAlmRuntimeCaptures()),
                sendMessage: async () => ({ ...replayed, verdict: 'delivered' })
            }
        });
        const refused = await refusing.run({ ...replayCommand, commandId: 'alm-replay-unknown-verdict' });
        expect(refused.error).toMatchObject({
            code: 'RALLAR_BLACK_BOX_ALM_INVALID_RUNTIME_RESULT',
            message: 'The page runtime returned no usable messages.send replay result.verdict.'
        });
    });

    it('submits a raw control through the page runtime and reads its carrier verdict, refusing an unknown one', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({ readSession: () => undefined, rallarRuntime: createAlmBrowserRuntimeFake(captures) });

        const result = await runtime.run(RAW_CONTROL_COMMAND);

        expect(result.ok, result.error?.message).toBe(true);
        expect(result.value).toEqual(CONTROL_SUBMISSION);
        expect(captures.submitControl[0]).toMatchObject({
            connection: 'default',
            carrier: 'rtc',
            typeId: 'al.control.ack.v1',
            msgId: 'control-1',
            ackedMsgId: 'msg-1',
            toPeerId: 'origin-session'
        });
        expect(topicsOf(runtime.state())).toContain('rallar.bb.messages.control');

        const unadmitted = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: {
                ...createAlmBrowserRuntimeFake(createAlmRuntimeCaptures()),
                submitControl: async () => ({
                    ...CONTROL_SUBMISSION,
                    verdict: 'refused',
                    reason: 'acked-message-unknown',
                    traceId: undefined
                })
            }
        });
        const unknownAck = await unadmitted.run({ ...RAW_CONTROL_COMMAND, commandId: 'alm-raw-control-unknown-ack' });
        expect(unknownAck.value).toEqual({
            msgId: 'control-1',
            typeId: 'al.control.ack.v1',
            carrier: 'rtc',
            verdict: 'refused',
            reason: 'acked-message-unknown'
        });
        expect(unknownAck.value).not.toHaveProperty('traceId');

        const untraced = { msgId: 'control-1', typeId: 'al.control.ack.v1', carrier: 'rtc', verdict: 'admitted' };
        for (
            const [label, submission] of [
                ['an admitted result without a trace', untraced],
                ['a trace outside the trace grammar', { ...untraced, traceId: 'bad trace!' }],
                ['a trace on the unknown-ack refusal', {
                    ...untraced,
                    verdict: 'refused',
                    reason: 'acked-message-unknown',
                    traceId: 'trace-acked-received'
                }]
            ] as const
        ) {
            const malformed = await createDefaultRallarBlackBoxBrowserTestRuntime({
                readSession: () => undefined,
                rallarRuntime: {
                    ...createAlmBrowserRuntimeFake(createAlmRuntimeCaptures()),
                    submitControl: async () => submission as never
                }
            }).run({ ...RAW_CONTROL_COMMAND, commandId: 'alm-raw-control-malformed-trace' });
            expect(malformed.error, label).toMatchObject({
                code: 'RALLAR_BLACK_BOX_ALM_INVALID_RUNTIME_RESULT',
                message: 'The page runtime returned no usable messages.control result.traceId.'
            });
        }

        const refusing = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: {
                ...createAlmBrowserRuntimeFake(createAlmRuntimeCaptures()),
                submitControl: async () => ({ ...CONTROL_SUBMISSION, verdict: 'delivered' })
            }
        });
        const refused = await refusing.run({ ...RAW_CONTROL_COMMAND, commandId: 'alm-raw-control-unknown-verdict' });
        expect(refused.error).toMatchObject({
            code: 'RALLAR_BLACK_BOX_ALM_INVALID_RUNTIME_RESULT',
            message: 'The page runtime returned no usable messages.control result.verdict.'
        });
    });

    it('resolves the message a raw control answers from an earlier result, and fails naming a reference none returned', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({ readSession: () => undefined, rallarRuntime: createAlmBrowserRuntimeFake(captures) });
        const answer = {
            ...RAW_CONTROL_COMMAND,
            msgId: 'retired-ack-{resultCache.alm-send.value.msgId}',
            ackedMsgId: '{resultCache.alm-send.value.msgId}',
            toPeerId: 'origin-{resultCache.alm-send.value.carrier}'
        };
        const send = { kind: 'messages.send', commandId: 'alm-send', carrier: 'ws', typeId: 'alm.test', payload: {} } as const;

        const resolved = await runtime.run({
            kind: 'recipe.run',
            recipe: { schemaVersion: 1, recipeId: 'raw-control-answer', name: 'raw control answer', commands: [send, answer] }
        });

        expect(resolved.ok, resolved.error?.message).toBe(true);
        expect(captures.submitControl[0]).toMatchObject({
            msgId: 'retired-ack-msg-1',
            ackedMsgId: 'msg-1',
            toPeerId: 'origin-ws'
        });

        const unresolved = await createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(createAlmRuntimeCaptures())
        }).run({ ...answer, commandId: 'alm-raw-control-unresolved' });
        expect(unresolved.error).toMatchObject({
            code: 'RALLAR_BLACK_BOX_ALM_INVALID_COMMAND_INPUT',
            message: 'messages.control names resultCache.alm-send.value.msgId, which no earlier command of this recipe returned.'
        });
    });

    it('resolves the recipient a raw control speaks for from an earlier result, and fails naming a reference none returned', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({ readSession: () => undefined, rallarRuntime: createAlmBrowserRuntimeFake(captures) });
        const answer = { ...RAW_CONTROL_COMMAND, logicalRecipientPeerId: 'session-{resultCache.alm-send.value.carrier}' };
        const send = { kind: 'messages.send', commandId: 'alm-send', carrier: 'ws', typeId: 'alm.test', payload: {} } as const;

        const resolved = await runtime.run({
            kind: 'recipe.run',
            recipe: { schemaVersion: 1, recipeId: 'raw-control-recipient', name: 'raw control recipient', commands: [send, answer] }
        });

        expect(resolved.ok, resolved.error?.message).toBe(true);
        expect(captures.submitControl[0]).toMatchObject({ logicalRecipientPeerId: 'session-ws' });

        const missingCaptures = createAlmRuntimeCaptures();
        const unresolved = await createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(missingCaptures)
        }).run({
            ...RAW_CONTROL_COMMAND,
            commandId: 'alm-raw-control-missing-recipient',
            logicalRecipientPeerId: '{resultCache.alm-missing.value.senderId}'
        });
        expect(unresolved.error).toMatchObject({
            code: 'RALLAR_BLACK_BOX_ALM_INVALID_COMMAND_INPUT',
            message: 'messages.control names resultCache.alm-missing.value.senderId, which no earlier command of this recipe returned.'
        });
        expect(missingCaptures.submitControl).toEqual([]);
    });

    it('carries a rejected send through as a successful command value with its envelope msgId', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: {
                ...createAlmBrowserRuntimeFake(captures),
                sendMessage: async (input) => {
                    captures.sendMessage.push(input);
                    return REJECTED_SEND_DIAGNOSTICS;
                }
            }
        });
        await runtime.run({
            kind: 'configure',
            commandId: 'alm-configure-rejected',
            config: { defaults: { connection: 'aliceRtc' } }
        });

        const sent = await runtime.run({
            kind: 'messages.send',
            commandId: 'alm-send-rejected',
            carrier: 'ws',
            typeId: 'alm.conformance',
            payload: { oversized: true },
            handleId: 'handle-rejected'
        });

        expect(sent.ok, sent.error?.message).toBe(true);
        expect(sent.value).toEqual({
            handleId: 'handle-rejected',
            msgId: 'msg-rejected',
            carrier: 'ws',
            status: 'rejected',
            reason: '$.payload: Payload exceeds 65536 bytes.',
            traceId: 'trace-rejected',
            corrId: 'msg-rejected'
        });
        expect(topicsOf(runtime.state())).toContain('rallar.bb.messages.sent');
    });

    it('injects the connection, handle, and observe timeout the page runtime requires', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(captures)
        });
        await runtime.run({
            kind: 'configure',
            commandId: 'alm-configure-defaults',
            config: { defaults: { connection: 'aliceRtc' } }
        });

        await runtime.run({
            kind: 'messages.send',
            commandId: 'alm-send-defaults',
            carrier: 'rtc',
            typeId: 'alm.conformance',
            payload: { n: 2 }
        });
        await runtime.run({
            kind: 'messages.observe',
            commandId: 'alm-observe-defaults',
            handleId: 'alm-send-defaults',
            state: ['acknowledged'],
            timeoutMs: 1_500
        });

        expect(captures.sendMessage[0]).toMatchObject({
            connection: 'aliceRtc',
            handleId: 'alm-send-defaults',
            carrier: 'rtc',
            typeId: 'alm.conformance'
        });
        expect(captures.observeDelivery[0]).toMatchObject({
            connection: 'aliceRtc',
            handleId: 'alm-send-defaults',
            state: ['acknowledged'],
            timeoutMs: 1_500
        });
    });

    it('counts inbound typed messages and fails when the window closes short', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(captures)
        });
        await runtime.run({
            kind: 'configure',
            commandId: 'alm-configure-received',
            config: { defaults: { connection: 'aliceRtc' } }
        });
        runtime.receiveRallarBrowserEvent(inboundMessageEvent('msg-1'));

        const matched = await runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-matched',
            typeId: 'alm.conformance',
            msgId: 'msg-1',
            count: 1,
            windowMs: 40
        });
        const short = await runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-short',
            typeId: 'alm.conformance',
            count: 2,
            windowMs: 40
        });

        expect(matched.ok, matched.error?.message).toBe(true);
        expect(matched.value).toEqual({
            typeId: 'alm.conformance',
            msgId: 'msg-1',
            count: 1,
            observed: 1,
            absent: false,
            received: [{ msgId: 'msg-1', traceId: 'trace-inbound-1', corrId: 'msg-1', transport: 'ws' }]
        });
        expect(short.ok).toBe(false);
        expect(short.value).toMatchObject({ count: 2, observed: 1, absent: false });
        expect(topicsOf(runtime.state())).toContain('rallar.bb.messages.received');
    });

    it('lists each matched copy\'s identity in arrival order and leaves out another typeId', async () => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(createAlmRuntimeCaptures())
        });
        runtime.receiveRallarBrowserEvent(inboundMessageEvent('msg-1', 'alm.conformance', 'trace-first'));
        runtime.receiveRallarBrowserEvent(inboundMessageEvent('msg-other', 'alm.other', 'trace-other'));
        runtime.receiveRallarBrowserEvent(inboundMessageEvent('msg-2', 'alm.conformance', 'trace-second'));

        const counted = await runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-listed',
            connection: 'aliceRtc',
            typeId: 'alm.conformance',
            count: 2,
            windowMs: 40
        });

        expect(counted.ok, counted.error?.message).toBe(true);
        expect(counted.value).toMatchObject({
            observed: 2,
            received: [
                { msgId: 'msg-1', traceId: 'trace-first', corrId: 'msg-1', transport: 'ws' },
                { msgId: 'msg-2', traceId: 'trace-second', corrId: 'msg-2', transport: 'ws' }
            ]
        });
        // The result carries the unbounded copy list; its diagnostic stays a fixed-size summary.
        const diagnostic = runtime.state().events.find((event) => event.topic === 'rallar.bb.messages.received' && event.commandId === 'alm-received-listed');
        expect(isJsonRecordValue(diagnostic?.payload) ? diagnostic.payload.data : undefined)
            .toEqual({ typeId: 'alm.conformance', count: 2, observed: 2, absent: false });
        expect(JSON.stringify(diagnostic)).not.toContain('trace-first');
    });

    it.each([
        ['ascends', [1, 2, 3], true],
        ['skips a value and still ascends', [1, 2, 5], true],
        ['arrives out of order', [1, 3, 2], false],
        ['repeats a value', [1, 2, 2], false],
        ['lacks the field in one copy', [1, undefined, 3], false],
        ['holds a text where a number belongs', [1, '2', 3], false]
    ])('claims that a payload field ascends in arrival order when it %s', async (_label, sequence, ascending) => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(createAlmRuntimeCaptures())
        });
        sequence.forEach((seq, index) => {
            const event = inboundMessageEvent(`msg-${index}`);
            runtime.receiveRallarBrowserEvent({
                ...event,
                data: { ...event.data, payload: seq === undefined ? { other: index } : { seq } }
            });
        });

        const ordered = await runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-ordered',
            connection: 'aliceRtc',
            typeId: 'alm.conformance',
            count: 3,
            ascendingBy: 'seq',
            windowMs: 40
        });

        expect(ordered.ok).toBe(ascending);
        expect(ordered.value).toMatchObject({ count: 3, observed: 3, ascending });
        expect(ordered.error?.code).toBe(ascending ? undefined : 'RALLAR_BLACK_BOX_ALM_MESSAGES_NOT_ASCENDING');
        const diagnostic = runtime.state().events.find((event) => event.commandId === 'alm-received-ordered' && event.topic === 'rallar.bb.messages.received');
        expect(isJsonRecordValue(diagnostic?.payload) ? diagnostic.payload.data : undefined).toMatchObject({ ascending });
    });

    it('reports a short count before an order, and still says whether the copies it saw ascend', async () => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(createAlmRuntimeCaptures())
        });
        const event = inboundMessageEvent('msg-1');
        runtime.receiveRallarBrowserEvent({ ...event, data: { ...event.data, payload: { seq: 1 } } });

        const short = await runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-short-ordered',
            connection: 'aliceRtc',
            typeId: 'alm.conformance',
            count: 2,
            ascendingBy: 'seq',
            windowMs: 40
        });

        expect(short.ok).toBe(false);
        expect(short.error?.code).toBe('RALLAR_BLACK_BOX_ALM_MESSAGES_NOT_RECEIVED');
        expect(short.value).toMatchObject({ count: 2, observed: 1, ascending: true });
    });

    it('fails a presence count once its stall window passes with no new copy, long before its window closes', async () => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(createAlmRuntimeCaptures())
        });
        runtime.receiveRallarBrowserEvent(inboundMessageEvent('msg-1'));

        const startedAt = Date.now();
        const stalled = await runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-stalled',
            connection: 'aliceRtc',
            typeId: 'alm.conformance',
            count: 3,
            stallMs: 200,
            windowMs: 60_000
        });

        expect(Date.now() - startedAt).toBeLessThan(10_000);
        expect(stalled.ok).toBe(false);
        expect(stalled.value).toMatchObject({ count: 3, observed: 1, absent: false, stall: { stallMs: 200, stalled: true } });
        const diagnostic = runtime.state().events.find((event) => event.commandId === 'alm-received-stalled' && event.topic === 'rallar.bb.messages.received');
        expect(isJsonRecordValue(diagnostic?.payload) ? diagnostic.payload.data : undefined).toMatchObject({ stall: { stallMs: 200, stalled: true } });
        expect(stalled.error).toMatchObject({
            code: 'RALLAR_BLACK_BOX_ALM_MESSAGES_NOT_RECEIVED',
            message: 'messages.received observed 1 alm.conformance messages against count 3, no new copy arriving ' +
                'within its 200 ms stall window.'
        });
    });

    it('keeps a presence count open past its stall window while each copy arrives within it', async () => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(createAlmRuntimeCaptures())
        });
        const arrivals = (async () => {
            for (const index of [1, 2, 3, 4, 5, 6]) {
                await sleepMs(300);
                runtime.receiveRallarBrowserEvent(inboundMessageEvent(`msg-${index}`));
            }
        })();

        const startedAt = Date.now();
        const counted = await runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-progressing',
            connection: 'aliceRtc',
            typeId: 'alm.conformance',
            count: 6,
            stallMs: 1_000,
            windowMs: 20_000
        });
        await arrivals;

        expect(counted.ok, counted.error?.message).toBe(true);
        expect(counted.value).toMatchObject({ count: 6, observed: 6, stall: { stallMs: 1_000, stalled: false } });
        expect(Date.now() - startedAt).toBeGreaterThan(1_000);
    });

    it('lets no inbound message of another type reset the stall clock', async () => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(createAlmRuntimeCaptures())
        });
        runtime.receiveRallarBrowserEvent(inboundMessageEvent('msg-1'));
        const others = sendOtherTypeMessages(runtime, 2_000);

        const startedAt = Date.now();
        const stalled = await runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-stalled-among-others',
            connection: 'aliceRtc',
            typeId: 'alm.conformance',
            count: 2,
            stallMs: 500,
            windowMs: 20_000
        });
        const elapsedMs = Date.now() - startedAt;
        await others;

        expect(stalled.value).toMatchObject({ observed: 1, stall: { stallMs: 500, stalled: true } });
        expect(elapsedMs).toBeLessThan(1_500);
    });

    // A recent history evicts old copies, so the count of retained copies can stand still while new copies arrive.
    it('counts a newly arriving copy as progress though a recent history evicted older ones', async () => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(createAlmRuntimeCaptures()),
            eventHistory: { mode: 'recent', maxEvents: 2 }
        });
        let arriving = true;
        const arrivals = (async () => {
            for (let index = 0; arriving; index++) {
                runtime.receiveRallarBrowserEvent(inboundMessageEvent(`msg-${index}`));
                await sleepMs(100);
            }
        })();

        const counted = await runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-evicting',
            connection: 'aliceRtc',
            typeId: 'alm.conformance',
            count: 10,
            stallMs: 1_000,
            windowMs: 2_500
        });
        arriving = false;
        await arrivals;

        expect(counted.ok).toBe(false);
        expect(counted.value).toMatchObject({ stall: { stallMs: 1_000, stalled: false } });
    });

    // Other inbound events can evict the newest matching copy itself; that loss is no new copy.
    it('reads no progress when a recent history evicts the newest matching copy', async () => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(createAlmRuntimeCaptures()),
            eventHistory: { mode: 'recent', maxEvents: 3 }
        });
        runtime.receiveRallarBrowserEvent(inboundMessageEvent('msg-1'));
        const evictions = (async () => {
            await sleepMs(1_000);
            await sendOtherTypeMessages(runtime, 300);
        })();

        const startedAt = Date.now();
        const stalled = await runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-copy-evicted',
            connection: 'aliceRtc',
            typeId: 'alm.conformance',
            count: 2,
            stallMs: 2_000,
            windowMs: 20_000
        });
        const elapsedMs = Date.now() - startedAt;
        await evictions;

        expect(stalled.value).toMatchObject({ stall: { stallMs: 2_000, stalled: true } });
        expect(elapsedMs).toBeLessThan(2_900);
    });

    it.each([
        ['states', 2, { ok: true, received: [{ msgId: 'msg-1', traceId: 'trace-inbound-1', corrId: 'msg-1', transport: 'ws', seq: 2 }] }],
        ['refuses, where it is no number,', '2', { ok: false, received: undefined }]
    ])('%s the sequence an ordered copy carries', async (_, seq, expected) => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(createAlmRuntimeCaptures())
        });
        const event = inboundMessageEvent('msg-1');
        runtime.receiveRallarBrowserEvent({ ...event, data: { ...event.data, seq } });

        const counted = await runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-sequenced',
            connection: 'aliceRtc',
            typeId: 'alm.conformance',
            count: 1,
            windowMs: 40
        });

        expect(counted.ok).toBe(expected.ok);
        expect(isJsonRecordValue(counted.value) ? counted.value.received : undefined).toEqual(expected.received);
    });

    it('fails a matched copy whose trace is outside the grammar as an invalid runtime result', async () => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(createAlmRuntimeCaptures())
        });
        runtime.receiveRallarBrowserEvent(inboundMessageEvent('msg-1', 'alm.conformance', 'trace:not-in-grammar'));

        const counted = await runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-untraced',
            connection: 'aliceRtc',
            typeId: 'alm.conformance',
            count: 1,
            windowMs: 40
        });

        expect(counted.ok).toBe(false);
        expect(counted.error).toMatchObject({
            code: 'RALLAR_BLACK_BOX_ALM_INVALID_RUNTIME_RESULT',
            message: 'The page runtime returned no usable messages.received event.data.traceId.'
        });
    });

    it('aborts a messages.received poll promptly when the recipe is cancelled', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(captures)
        });

        const startedAt = Date.now();
        const pending = runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-cancelled',
            typeId: 'alm.conformance',
            count: 1,
            windowMs: 60_000
        });
        await sleepMs(20);
        await runtime.run({
            kind: 'recipe.cancel',
            commandId: 'cancel-received',
            reason: 'operator requested stop'
        });
        const result = await pending;

        expect(Date.now() - startedAt).toBeLessThan(1_000);
        expect(result.ok).toBe(false);
        expect(result.error).toMatchObject({
            code: 'RALLAR_BLACK_BOX_ALM_COMMAND_ABORTED',
            message: 'operator requested stop'
        });
    });

    it('holds the absence window and fails when a matching message arrived', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(captures)
        });
        runtime.receiveRallarBrowserEvent(inboundMessageEvent('msg-9'));

        const violated = await runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-absent',
            connection: 'aliceRtc',
            typeId: 'alm.conformance',
            count: 1,
            absent: true,
            windowMs: 20
        });
        const clean = await runtime.run({
            kind: 'messages.received',
            commandId: 'alm-received-absent-clean',
            connection: 'aliceRtc',
            typeId: 'alm.other',
            count: 1,
            absent: true,
            windowMs: 20
        });

        expect(violated.ok).toBe(false);
        expect(violated.value).toMatchObject({ observed: 1, absent: true });
        expect(clean.ok, clean.error?.message).toBe(true);
        expect(clean.value).toMatchObject({ observed: 0, absent: true });
    });

    it('injects faults, reads storage counters, and records the agent reload request', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(captures)
        });

        const injected = await runtime.run({
            kind: 'fault.inject',
            commandId: 'alm-fault',
            faultId: 'drop-first-ack',
            carrier: 'ws',
            match: { controlType: 'ack', typeId: 'alm.conformance' },
            action: 'drop',
            remaining: 1
        });
        const counters = await runtime.run({
            kind: 'storage.counters',
            commandId: 'alm-counters',
            reset: true
        });
        const reload = await runtime.run({
            kind: 'agent.reload',
            commandId: 'alm-reload',
            readyTimeoutMs: 30_000
        });

        expect(injected.ok, injected.error?.message).toBe(true);
        expect(injected.value).toEqual({ faultId: 'drop-first-ack', injected: true, acted: FAULT_ACTED_COUNTS });
        expect(captures.injectFault[0]).toMatchObject({
            faultId: 'drop-first-ack',
            carrier: 'ws',
            remaining: 1
        });
        expect(counters.ok, counters.error?.message).toBe(true);
        expect(counters.value).toEqual({
            total: 7,
            byOwner: { 'al-admission': 3, 'al-work': 4 },
            byKind: { read: 3, 'work-write': 4 },
            workProbeCount: 0,
            workNonProbeCount: 4,
            reset: true
        });
        expect(captures.readStorageCounters[0]).toMatchObject({ reset: true });
        expect(reload.ok, reload.error?.message).toBe(true);
        expect(reload.value).toEqual({ requested: true, readyTimeoutMs: 30_000 });
        expect(topicsOf(runtime.state())).toEqual(
            expect.arrayContaining([
                'rallar.bb.fault.injected',
                'rallar.bb.storage.counters',
                'rallar.bb.agent.reload_requested'
            ])
        );
    });

    it.each([
        ['no counts', null],
        ['counts that miss a decision', { drop: 1, delay: 0, rewrite: 0, 'not-ready': 0 }]
    ])('fails a transport fault injection whose page answers %s', async (_label, answer) => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: { ...createAlmBrowserRuntimeFake(captures), injectFault: async () => answer }
        });

        const injected = await runtime.run({
            kind: 'fault.inject',
            commandId: 'alm-fault',
            faultId: 'lose-some',
            carrier: 'rtc',
            match: { typeId: 'alm.conformance' },
            action: { loss: { ratio: 0.2, seed: 7 } },
            remaining: 0
        });

        expect(injected.ok).toBe(false);
        expect(injected.error?.message).toContain('fault.inject result');
    });

    it('awaits a reply through the page runtime, ending the page wait before the command budget so a timeout is its value', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: {
                ...createAlmBrowserRuntimeFake(captures),
                awaitReply: async (input) => {
                    captures.awaitReply.push(input);
                    return input.handleId === 'handle-1'
                        ? REPLY_OUTCOME
                        : { handleId: 'handle-2', status: 'timeout', state: 'acknowledged', corrId: 'msg-2' };
                }
            }
        });

        const replied = await runtime.run({ kind: 'messages.awaitReply', commandId: 'alm-await-reply', handleId: 'handle-1', timeoutMs: 2_000 });
        const timedOut = await runtime.run({ kind: 'messages.awaitReply', commandId: 'alm-await-timeout', handleId: 'handle-2', timeoutMs: 2_000 });

        expect(replied.ok, replied.error?.message).toBe(true);
        expect(replied.value).toEqual(REPLY_OUTCOME);
        expect(timedOut.ok, timedOut.error?.message).toBe(true);
        expect(timedOut.value).toEqual({ handleId: 'handle-2', status: 'timeout', state: 'acknowledged', corrId: 'msg-2' });
        expect(captures.awaitReply[0]).toMatchObject({ connection: 'default', handleId: 'handle-1' });
        const pageTimeoutMs = Number(captures.awaitReply[0]?.timeoutMs);
        expect(pageTimeoutMs).toBeLessThanOrEqual(2_000 - ALM_PAGE_WAIT_RESPONSE_MARGIN_MS);
        expect(pageTimeoutMs).toBeGreaterThan(2_000 - ALM_PAGE_WAIT_RESPONSE_MARGIN_MS - 500);
        expect(topicsOf(runtime.state())).toContain('rallar.bb.messages.reply_awaited');
    });

    it.each([
        { field: 'status', value: { ...REPLY_OUTCOME, status: 'lost' } },
        { field: 'state', value: { ...REPLY_OUTCOME, state: 'delivered' } },
        { field: 'corrId', value: { ...REPLY_OUTCOME, corrId: undefined } },
        { field: 'reply', value: { ...REPLY_OUTCOME, reply: undefined } },
        { field: 'reply.senderId', value: { ...REPLY_OUTCOME, reply: { ...REPLY_OUTCOME.reply, senderId: 7 } } },
        { field: 'reply.traceId', value: { ...REPLY_OUTCOME, reply: { ...REPLY_OUTCOME.reply, traceId: undefined } } },
        { field: 'reply.traceId', value: { ...REPLY_OUTCOME, reply: { ...REPLY_OUTCOME.reply, traceId: 'trace with spaces' } } }
    ])('fails a reply wait whose page-runtime result carries an unusable $field', async ({ field, value }) => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: { ...createAlmBrowserRuntimeFake(createAlmRuntimeCaptures()), awaitReply: async () => value }
        });

        const result = await runtime.run({ kind: 'messages.awaitReply', commandId: 'alm-await-malformed', handleId: 'handle-1', timeoutMs: 2_000 });

        expect(result.ok).toBe(false);
        expect(result.error).toMatchObject({
            code: 'RALLAR_BLACK_BOX_ALM_INVALID_RUNTIME_RESULT',
            message: `The page runtime returned no usable messages.awaitReply result.${field}.`
        });
    });

    it('replies to a received message through the page runtime and reports the reply handle', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(captures)
        });

        const result = await runtime.run({
            kind: 'messages.reply',
            commandId: 'alm-reply',
            typeId: 'alm.conformance',
            index: 2,
            payload: { ok: true },
            handleId: 'reply-handle-1'
        });

        expect(result.ok, result.error?.message).toBe(true);
        expect(result.value).toEqual(REPLY_SUBMISSION);
        expect(captures.reply).toEqual([
            expect.objectContaining({ connection: 'default', typeId: 'alm.conformance', index: 2, payload: { ok: true }, handleId: 'reply-handle-1' })
        ]);
        expect(topicsOf(runtime.state())).toContain('rallar.bb.messages.replied');
    });

    it('cancels a delivery and reads its receipts through the page runtime', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(captures)
        });

        const receipts = await runtime.run({
            kind: 'messages.receipts',
            commandId: 'alm-receipts',
            handleId: 'handle-1'
        });
        const cancelled = await runtime.run({
            kind: 'messages.cancel',
            commandId: 'alm-cancel',
            handleId: 'handle-1'
        });

        expect(receipts.ok, receipts.error?.message).toBe(true);
        expect(receipts.value).toMatchObject({ handleId: 'handle-1', state: 'acknowledged' });
        expect(cancelled.ok, cancelled.error?.message).toBe(true);
        expect(cancelled.value).toMatchObject({ handleId: 'handle-1', state: 'cancelled' });
        expect(captures.readReceipts[0]).toMatchObject({ connection: 'default', handleId: 'handle-1' });
        expect(topicsOf(runtime.state())).toEqual(
            expect.arrayContaining(['rallar.bb.messages.receipts', 'rallar.bb.messages.cancelled'])
        );
    });

    it('subscribes, reads and unsubscribes a topic token and drops the product socket through the page runtime', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: createAlmBrowserRuntimeFake(captures)
        });

        const subscribed = await runtime.run({ kind: 'messages.subscribe', commandId: 'subscribe-t1', subscriptionId: 't1' });
        const read = await runtime.run({ kind: 'messages.subscriptions', commandId: 'read-subscriptions' });
        const unsubscribed = await runtime.run({ kind: 'messages.unsubscribe', commandId: 'unsubscribe-t1', subscriptionId: 't1' });
        const dropped = await runtime.run({
            kind: 'fault.inject',
            commandId: 'drop-socket',
            faultId: 'drop-product-socket',
            carrier: 'product-socket',
            action: 'close'
        });

        expect([subscribed.value, unsubscribed.value]).toEqual([
            { subscriptionId: 't1', status: 'active' },
            { subscriptionId: 't1', status: 'lapsed' }
        ]);
        expect(read.value).toEqual(TOPIC_SUBSCRIPTIONS);
        expect(dropped.value).toEqual({ faultId: 'drop-product-socket', injected: true });
        expect(captures.subscribeTopic[0]).toMatchObject({ connection: 'default', subscriptionId: 't1' });
        expect(Number(captures.subscribeTopic[0]?.timeoutMs)).toBeGreaterThan(0);
        expect(captures.unsubscribeTopic[0]).toMatchObject({ connection: 'default', subscriptionId: 't1' });
        expect(captures.readTopicSubscriptions[0]).toMatchObject({ connection: 'default' });
        expect(captures.injectFault[0]).toMatchObject({
            faultId: 'drop-product-socket',
            carrier: 'product-socket',
            action: 'close'
        });
        expect(captures.injectFault[0]).not.toHaveProperty('match');
        expect(topicsOf(runtime.state())).toEqual(expect.arrayContaining([
            'rallar.bb.messages.subscribed',
            'rallar.bb.messages.subscriptions',
            'rallar.bb.messages.unsubscribed'
        ]));
    });

    it.each([
        { kind: 'messages.subscribe' as const, value: { subscriptionId: 't1', status: 'gone' }, field: 'status' },
        {
            kind: 'messages.subscriptions' as const,
            value: { connectionGenerationId: 7, subscriptions: [] },
            field: 'connectionGenerationId'
        },
        {
            kind: 'messages.subscriptions' as const,
            value: { connectionGenerationId: null, subscriptions: [{ subscriptionId: 't1', status: 'active' }] },
            field: 'subscriptions'
        }
    ])('fails a $kind whose page-runtime result carries an unusable $field', async ({ kind, value }) => {
        const fake = createAlmBrowserRuntimeFake(createAlmRuntimeCaptures());
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: { ...fake, subscribeTopic: async () => value, readTopicSubscriptions: async () => value }
        });

        const result = await runtime.run(
            kind === 'messages.subscribe'
                ? { kind, commandId: 'malformed-subscription', subscriptionId: 't1' }
                : { kind: 'messages.subscriptions', commandId: 'malformed-subscription' }
        );

        expect(result.ok).toBe(false);
        expect(result.error?.code).toBe('RALLAR_BLACK_BOX_ALM_INVALID_RUNTIME_RESULT');
    });

    it('fails a command whose page-runtime result is missing a field instead of defaulting it', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: {
                ...createAlmBrowserRuntimeFake(captures),
                readStorageCounters: async () => ({ total: 4, byOwner: { 'al-admission': 4 }, byKind: {} })
            }
        });

        const result = await runtime.run({
            kind: 'storage.counters',
            commandId: 'alm-counters-malformed',
            reset: false
        });

        expect(result.ok).toBe(false);
        expect(result.error).toMatchObject({
            code: 'RALLAR_BLACK_BOX_ALM_INVALID_RUNTIME_RESULT',
            message: 'The page runtime returned no usable storage.counters result.byOwner.al-work.'
        });
    });

    it.each([
        { field: 'receiptMode', value: 'server' },
        { field: 'expectedRecipientPeerIds', value: 'bob-session' },
        { field: 'confirmedRecipientPeerIds', value: [7] },
        { field: 'unconfirmedRecipientPeerIds', value: undefined },
        { field: 'attemptOutcomes', value: ['delivered'] },
        { field: 'attemptCarriers', value: ['server', 'ws'] },
        { field: 'attemptCarriers', value: ['ws'] },
        { field: 'attemptRefusalReasons', value: ['busy'] },
        { field: 'attemptRefusalReasons', value: undefined },
        { field: 'relayRejection', value: { relay: 'trusted-server' } },
        { field: 'relayRejection', value: { relay: 'trusted-server', peerId: 'server-1', reason: 'resync-required' } },
        { field: 'relayRejection', value: { relay: 'peer', reason: 'resync-required' } },
        { field: 'relayRejection', value: { relay: 'peer', peerId: 'relay-session', reason: 'unauthorized' } },
        { field: 'carrierFallback', value: { from: 'rtc', to: 'ws', reason: 'deadline', atMs: 5, detail: 'x' } },
        { field: 'carrierFallback', value: { from: 'server', to: 'ws', reason: 'not-ready', atMs: 5, detail: 'x' } },
        { field: 'carrierFallback', value: { from: 'rtc', to: 'ws', reason: 'not-ready' } }
    ])('fails an observation whose page-runtime result carries an unusable $field', async ({ field, value }) => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: {
                ...createAlmBrowserRuntimeFake(createAlmRuntimeCaptures()),
                observeDelivery: async () => ({ ...DELIVERY_OBSERVATION, [field]: value })
            }
        });

        const result = await runtime.run({
            kind: 'messages.observe',
            commandId: 'alm-observe-malformed-recipients',
            handleId: 'handle-1',
            state: ['acknowledged'],
            timeoutMs: 2_500
        });

        expect(result.ok).toBe(false);
        expect(result.error).toMatchObject({
            code: 'RALLAR_BLACK_BOX_ALM_INVALID_RUNTIME_RESULT',
            message: `The page runtime returned no usable delivery observation.${field}.`
        });
    });

    it.each([
        { field: 'traceId', value: { ...SEND_DIAGNOSTICS, traceId: undefined } },
        { field: 'traceId', value: { ...SEND_DIAGNOSTICS, traceId: 'trace with spaces' } },
        { field: 'corrId', value: { ...SEND_DIAGNOSTICS, corrId: undefined } }
    ])('fails a send whose page-runtime result carries an unusable $field', async ({ field, value }) => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: {
                ...createAlmBrowserRuntimeFake(createAlmRuntimeCaptures()),
                sendMessage: async () => value
            }
        });

        const result = await runtime.run({
            kind: 'messages.send',
            commandId: 'alm-send-unusable-identity',
            connection: 'aliceRtc',
            carrier: 'ws',
            typeId: 'alm.conformance',
            payload: { n: 1 },
            handleId: 'handle-1'
        });

        expect(result.ok).toBe(false);
        expect(result.error).toMatchObject({
            code: 'RALLAR_BLACK_BOX_ALM_INVALID_RUNTIME_RESULT',
            message: `The page runtime returned no usable messages.send result.${field}.`
        });
    });

    it.each([
        { field: 'traceId', value: { ...REPLY_SUBMISSION, traceId: undefined } },
        { field: 'traceId', value: { ...REPLY_SUBMISSION, traceId: 'trace with spaces' } },
        { field: 'corrId', value: { ...REPLY_SUBMISSION, corrId: undefined } }
    ])('fails a reply whose page-runtime result carries an unusable $field', async ({ field, value }) => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: { ...createAlmBrowserRuntimeFake(createAlmRuntimeCaptures()), reply: async () => value }
        });

        const result = await runtime.run({
            kind: 'messages.reply',
            commandId: 'alm-reply-unusable-identity',
            typeId: 'alm.conformance',
            index: 1,
            payload: { ok: true },
            handleId: 'reply-handle-1'
        });

        expect(result.ok).toBe(false);
        expect(result.error).toMatchObject({
            code: 'RALLAR_BLACK_BOX_ALM_INVALID_RUNTIME_RESULT',
            message: `The page runtime returned no usable messages.reply result.${field}.`
        });
    });

    it('fails a send whose page-runtime result names an unknown carrier', async () => {
        const captures = createAlmRuntimeCaptures();
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
            readSession: () => undefined,
            rallarRuntime: {
                ...createAlmBrowserRuntimeFake(captures),
                sendMessage: async () => ({ ...SEND_DIAGNOSTICS, carrier: 'quic' })
            }
        });

        const result = await runtime.run({
            kind: 'messages.send',
            commandId: 'alm-send-unknown-carrier',
            connection: 'aliceRtc',
            carrier: 'ws',
            typeId: 'alm.conformance',
            payload: { n: 1 },
            handleId: 'handle-1'
        });

        expect(result.ok).toBe(false);
        expect(result.error).toMatchObject({
            code: 'RALLAR_BLACK_BOX_ALM_INVALID_RUNTIME_RESULT',
            message: 'The page runtime returned no usable messages.send result.carrier.'
        });
    });

    it('accepts an except-list by lane role on messages.send, and refuses an unknown role, an empty or repeated list and one beside a replay', () => {
        const send = {
            kind: 'messages.send',
            commandId: 'send-except',
            carrier: 'ws',
            typeId: 'alm.conformance',
            payload: { n: 1 }
        };
        for (const exceptPeers of [['receiver'], ['receiver', 'recipient-b']]) {
            const command = { ...send, exceptPeers };
            expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send', command)).ok)
                .toBe(true);
            expect(validateRallarBlackBoxTestCommand(command)).toEqual({ ok: true });
        }

        // The schema states no uniqueness, so a repeated role is the validator's to refuse.
        const refused: [string[], boolean][] = [[['sibling'], false], [[], false], [['receiver', 'receiver'], true]];
        for (const [exceptPeers, schemaAccepts] of refused) {
            const command = { ...send, exceptPeers };
            expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipeWithCommand('send', command)).ok)
                .toBe(schemaAccepts);
            const control = validateRallarBlackBoxTestCommand(command);
            expect(control.ok).toBe(false);
            if (!control.ok) {
                expect(control.messages).toEqual([
                    'messages.send.exceptPeers must list one or two of receiver, recipient-b, each once.'
                ]);
            }
        }
        const replay = validateRallarBlackBoxTestCommand({
            kind: 'messages.send',
            commandId: 'send-replay-except',
            replayOnCarrier: { handleId: 'h-1', carrier: 'ws' },
            exceptPeers: ['receiver']
        });
        expect(replay.ok).toBe(false);
        if (!replay.ok) {
            expect(replay.messages).toEqual([
                'messages.send.exceptPeers is not allowed on a replay; a replay names only connection and replayOnCarrier.'
            ]);
        }
    });

    it('classifies the page runtime rejections by their exported message prefixes', async () => {
        const cases = [
            {
                commandId: 'alm-receipts-timeout',
                message: `${BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES.deliveryStateTimeout} h-1 did not reach [acknowledged]; last state accepted`,
                code: 'RALLAR_BLACK_BOX_ALM_DELIVERY_STATE_TIMEOUT'
            },
            {
                commandId: 'alm-receipts-no-ports',
                message:
                    `${BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES.scriptedPortsUnavailable}: storage.counters needs a connection that names an application.`,
                code: 'RALLAR_BLACK_BOX_ALM_SCRIPTED_PORTS_UNAVAILABLE'
            },
            {
                commandId: 'alm-receipts-replay-unavailable',
                message: `${BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES.replayUnavailable}: no connected session.`,
                code: 'RALLAR_BLACK_BOX_ALM_REPLAY_UNAVAILABLE'
            },
            {
                commandId: 'alm-receipts-peer-unresolved',
                message: `${BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES.peerUnresolved}: messages.send.toPeer ` +
                    'receiver names no peer: the room holds 2 other live sessions of another principal, not exactly one, ' +
                    'and the room names no leader.',
                code: 'RALLAR_BLACK_BOX_ALM_PEER_UNRESOLVED'
            },
            {
                commandId: 'alm-receipts-send-not-refused',
                message: `${BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES.sendNotRefused}: messages.send h-1 ` +
                    'observes a call refusal, and the call opened msg-1.',
                code: 'RALLAR_BLACK_BOX_ALM_SEND_NOT_REFUSED'
            },
            {
                commandId: 'alm-receipts-reply-request-unreceived',
                message: `${BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES.replyRequestUnreceived}: messages.reply names ` +
                    'no received alm.conformance message at index 3; the page holds 2.',
                code: 'RALLAR_BLACK_BOX_ALM_REPLY_REQUEST_UNRECEIVED'
            },
            {
                commandId: 'alm-receipts-bad-input',
                message: 'delivery handle handleId is required.',
                code: 'RALLAR_BLACK_BOX_ALM_INVALID_COMMAND_INPUT'
            }
        ];

        for (const testCase of cases) {
            const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
                readSession: () => undefined,
                rallarRuntime: {
                    ...createAlmBrowserRuntimeFake(createAlmRuntimeCaptures()),
                    readReceipts: () => Promise.reject(new TypeError(testCase.message))
                }
            });

            const result = await runtime.run({
                kind: 'messages.receipts',
                commandId: testCase.commandId,
                handleId: 'h-1'
            });

            expect(result.ok, testCase.commandId).toBe(false);
            expect(result.error).toMatchObject({ code: testCase.code, message: testCase.message });
        }
    });
});

async function runAlmKindThroughRtcSendStep(kind: string) {
    const provider = createRallarBlackBoxRtcProvider(createDefaultRallarBlackBoxTestRuntime(), { commandIdPrefix: 'rallar-bb' });
    return await runBlackBox(
        [
            {
                RTC: {
                    request: {
                        action: 'connect',
                        connection: 'aliceRtc',
                        provider: 'rallar-bb',
                        actor: 'alice',
                        roomId: 'room-1',
                        scenarioExecutionNumber: 1,
                        interactionExecutionNumber: 1
                    },
                    response: {}
                },
                connectAlice: {}
            },
            {
                RTC: {
                    request: {
                        action: 'send',
                        kind,
                        connection: 'aliceRtc',
                        provider: 'rallar-bb',
                        actor: 'alice',
                        roomId: 'room-1',
                        send: { n: 1 },
                        scenarioExecutionNumber: 1,
                        interactionExecutionNumber: 2
                    },
                    response: {}
                },
                aliceSendsBrowserOnlyKind: {}
            }
        ],
        0,
        { rtcProviders: { 'rallar-bb': provider } }
    );
}

describe('ALM commands on the in-process runner adapter', () => {
    it('fails the runner step for a browser-only ALM kind instead of reporting a pass', async () => {
        const report = await runAlmKindThroughRtcSendStep('messages.send');
        const step = report.resultsByName.aliceSendsBrowserOnlyKind[0];

        expect(report.summary.failure).toBe(1);
        expect(step.status).toBe('FAILURE');
        expect(step.result).toBe('messages.send requires a browser agent');
        expect(step.actual.code).toBe('browser-only-command');
    });

    it('rejects every browser-only kind instead of translating it to an RTC send', async () => {
        const client = createRallarBlackBoxRtcClient(
            createDefaultRallarBlackBoxTestRuntime(),
            { connection: 'alice' },
            { commandIdPrefix: 'rallar-bb' }
        );

        for (const kind of [...ALM_COMMAND_KINDS, 'rooms.leave', 'clock.offset']) {
            const outcome = await client.send({ n: 1 }, {
                request: { kind, connection: 'alice' }
            });

            expect(outcome).toEqual({
                status: 'failed',
                error: {
                    code: 'browser-only-command',
                    message: `${kind} requires a browser agent`
                }
            });
        }
    });
});

it.each(['submitted', 'pending-authority', 'unobservable'])('accepts %s in recipe delivery observations', (state) => {
    const recipe = recipeWithCommand('lifecycle', { kind: 'messages.observe', connection: 'alice', handleId: 'h-1', state: [state] });
    expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipe).ok).toBe(true);
    expect(validateRallarBlackBoxTestCommand(recipe.commands[0]).ok).toBe(true);
});
