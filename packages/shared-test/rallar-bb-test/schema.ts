import { AL_PUBLICATION_POLICY_LIMITS } from '@shared/al-contracts/publication/al-publication-policy.ts';

import { RALLAR_BLACK_BOX_ASSERT_OPERATORS } from './assert/assert-value-operators.ts';
import { RALLAR_BLACK_BOX_ASSERT_COMPARISON_OPERATORS } from './assert/is-assert-comparison.ts';
import {
    RALLAR_BLACK_BOX_DISTRIBUTED_ROLE_ASSIGNMENT_ORDERINGS,
    RALLAR_BLACK_BOX_DISTRIBUTED_ROLE_ASSIGNMENT_POLICY_MODES,
    RALLAR_BLACK_BOX_DISTRIBUTED_ROLE_PATTERNS,
    RALLAR_BLACK_BOX_DISTRIBUTED_START_MODES,
    RALLAR_BLACK_BOX_DISTRIBUTED_TARGET_POLICY_MODES
} from './distributed-run.ts';
import { RALLAR_BLACK_BOX_GROUP_ASSERTIONS_SCHEMA } from './distributed/rallar-black-box-group-assertions-schema.ts';
import {
    RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS,
    type RallarBlackBoxTestCommandKind
} from './rallar-black-box-test-contracts.ts';
import type { JsonSchema } from './schema/json-schema-validation.ts';
import { RALLAR_BLACK_BOX_COMMAND_CAPABILITIES } from './schema/rallar-black-box-command-capabilities.ts';
import {
    RALLAR_BLACK_BOX_COMMAND_BASE_FIELDS,
    RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES,
    RALLAR_BLACK_BOX_COMMAND_FIELDS,
    RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS,
    type RallarBlackBoxCommandFieldName,
    type RallarBlackBoxCommandFieldSet
} from './schema/rallar-black-box-command-fields.ts';
import { WAIT_TIMEOUT_FROM_PATTERN_SOURCE } from './wait/resolve-wait-match-result-references.ts';

export const RALLAR_BLACK_BOX_SCHEMA_VERSION = 1;
export const RALLAR_BLACK_BOX_RECIPE_SCHEMA_VERSION = RALLAR_BLACK_BOX_SCHEMA_VERSION;
export const RALLAR_BLACK_BOX_SUPPORTED_RECIPE_SCHEMA_VERSIONS = [
    RALLAR_BLACK_BOX_RECIPE_SCHEMA_VERSION
] as const;

const JSON_SCHEMA_DRAFT = 'https://json-schema.org/draft/2020-12/schema';
const SCHEMA_BASE_ID = 'https://rallar.dev/schemas/black-box';

const anySchema: JsonSchema = {};

const stringSchema: JsonSchema = { type: 'string' };
const nonEmptyStringSchema: JsonSchema = { type: 'string', pattern: '\\S' };
const numberSchema: JsonSchema = { type: 'number' };
const integerSchema: JsonSchema = { type: 'integer' };
const booleanSchema: JsonSchema = { type: 'boolean' };
const recordSchema: JsonSchema = { type: 'object', additionalProperties: true };
const rtcCaptureModeSchema: JsonSchema = { type: 'string', enum: ['off', 'signaling', 'native'] };
const directorStatusRefreshSchema: JsonSchema = { oneOf: [booleanSchema, { type: 'string', enum: ['when-absent'] }] };
const eventHistorySchema: JsonSchema = {
    oneOf: [
        { type: 'object', properties: { mode: { const: 'full' } }, required: ['mode'], additionalProperties: false },
        {
            type: 'object',
            properties: {
                mode: { const: 'recent' },
                maxEvents: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
            },
            required: ['mode', 'maxEvents'],
            additionalProperties: false
        }
    ]
};
const almDiagnosticsSchema: JsonSchema = { oneOf: [booleanSchema, { type: 'string', enum: ['admissions'] }] };
const rallarConnectionSchema: JsonSchema = {
    type: 'object',
    properties: { rtcCaptureMode: rtcCaptureModeSchema, almDiagnostics: almDiagnosticsSchema },
    additionalProperties: true
};
const stringRecordSchema: JsonSchema = { type: 'object', additionalProperties: stringSchema };
const recursiveCommandSchema: JsonSchema = { $ref: '#/$defs/command' };

type CommandPropertySchemas<Kind extends RallarBlackBoxTestCommandKind> = Readonly<
    Record<RallarBlackBoxCommandFieldName<(typeof RALLAR_BLACK_BOX_COMMAND_FIELDS)[Kind]>, JsonSchema>
>;

type ObjectPropertySchemas<FieldSet extends RallarBlackBoxCommandFieldSet> = Readonly<
    Record<RallarBlackBoxCommandFieldName<FieldSet>, JsonSchema>
>;

function commandBaseProperties(
    kind: RallarBlackBoxTestCommandKind
): Readonly<Record<'kind' | (typeof RALLAR_BLACK_BOX_COMMAND_BASE_FIELDS)[number], JsonSchema>> {
    return {
        kind: { const: kind },
        commandId: stringSchema,
        label: stringSchema,
        deadlineEpochMs: integerSchema,
        timeoutMs: integerSchema,
        metadata: recordSchema
    };
}

function strictCommandSchema<Kind extends RallarBlackBoxTestCommandKind>(
    kind: Kind,
    properties: CommandPropertySchemas<Kind>
): JsonSchema {
    return {
        type: 'object',
        required: ['kind', ...RALLAR_BLACK_BOX_COMMAND_FIELDS[kind].required],
        properties: {
            ...commandBaseProperties(kind),
            ...properties
        },
        additionalProperties: false
    };
}

function strictObjectSchema<FieldSet extends RallarBlackBoxCommandFieldSet>(
    fields: FieldSet,
    properties: ObjectPropertySchemas<FieldSet>
): JsonSchema {
    return {
        type: 'object',
        ...(fields.required.length > 0 ? { required: fields.required } : {}),
        properties,
        additionalProperties: false
    };
}

const inlineRecipeSchema: JsonSchema = { $ref: '#/$defs/recipe' };

const configSchema: JsonSchema = {
    type: 'object',
    properties: {
        eventHistory: eventHistorySchema,
        runId: stringSchema,
        agentId: stringSchema,
        environment: stringSchema,
        apiBaseUrl: stringSchema,
        actor: stringSchema,
        sessionId: stringSchema,
        roomId: stringSchema,
        transport: { type: 'string', enum: ['realtime', 'messages.rtc', 'messages.ws', 'ws', 'http'] },
        rallar: rallarConnectionSchema,
        browser: recordSchema,
        control: recordSchema,
        defaults: recordSchema,
        redaction: {
            type: 'object',
            properties: {
                keys: { type: 'array', items: stringSchema },
                keySubstrings: { type: 'array', items: stringSchema },
                secretValues: { type: 'array', items: stringSchema },
                replacement: stringSchema
            },
            additionalProperties: false
        }
    },
    additionalProperties: false
};

const rtcTransportSchema: JsonSchema = { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.rtcSendTransport };
const rtcSendObserveSchema: JsonSchema = { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.rtcSendObserve };
const rtcConnectTransportSchema: JsonSchema = {
    type: 'string',
    enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.rtcConnectTransport
};
const rtcConnectReadinessSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.rtcConnectReadiness, {
    minReadyPeers: { type: 'integer', minimum: 1 },
    timeoutMs: { type: 'integer', minimum: 1 },
    intervalMs: { type: 'integer', minimum: 1 }
});
const rtcStreamThresholdsSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.rtcStreamThresholds, {
    minSendSuccessRatio: { type: 'number', minimum: 0, maximum: 1 },
    maxDroppedFrames: { type: 'number', minimum: 0 },
    maxBackpressureCount: { type: 'number', minimum: 0 },
    maxP95SendDurationMs: { type: 'number', minimum: 0 },
    maxP99SendDurationMs: { type: 'number', minimum: 0 },
    maxAverageStartDriftMs: { type: 'number', minimum: 0 },
    maxStartDriftMs: { type: 'number', minimum: 0 },
    maxJitterMs: { type: 'number', minimum: 0 }
});
const crdtTransportSchema: JsonSchema = {
    type: 'string',
    enum: ['local-only', 'ws', 'rtc', 'ws-then-rtc', 'rtc-with-ws-fallback']
};
const crdtDurableCatchUpSchema: JsonSchema = {
    oneOf: [
        { const: false },
        { const: 'http' }
    ]
};
const crdtPathSchema: JsonSchema = { type: 'array', items: stringSchema };
const crdtUpdateIdArraySchema: JsonSchema = { type: 'array', items: stringSchema };
const crdtWaitOperatorSchema: JsonSchema = {
    type: 'string',
    enum: ['equals', 'notEquals', 'contains', 'exists', 'gte', 'lte']
};
const crdtOperationSchema: JsonSchema = {
    oneOf: [
        {
            type: 'object',
            required: ['kind', 'path', 'elementId', 'value'],
            properties: {
                kind: { const: 'orset.add' },
                path: crdtPathSchema,
                elementId: stringSchema,
                value: anySchema
            },
            additionalProperties: false
        },
        {
            type: 'object',
            required: ['kind', 'path', 'elementId', 'observedAddUpdateIds'],
            properties: {
                kind: { const: 'orset.remove' },
                path: crdtPathSchema,
                elementId: stringSchema,
                observedAddUpdateIds: crdtUpdateIdArraySchema
            },
            additionalProperties: false
        },
        {
            type: 'object',
            required: ['kind', 'path', 'value', 'policy'],
            properties: {
                kind: { const: 'register.set' },
                path: crdtPathSchema,
                value: anySchema,
                policy: { type: 'string', enum: ['lww', 'multi'] }
            },
            additionalProperties: false
        },
        {
            type: 'object',
            required: ['kind', 'path', 'key', 'value'],
            properties: {
                kind: { const: 'map.set' },
                path: crdtPathSchema,
                key: stringSchema,
                value: anySchema
            },
            additionalProperties: false
        },
        {
            type: 'object',
            required: ['kind', 'path', 'key', 'observedUpdateIds'],
            properties: {
                kind: { const: 'map.delete' },
                path: crdtPathSchema,
                key: stringSchema,
                observedUpdateIds: crdtUpdateIdArraySchema
            },
            additionalProperties: false
        },
        {
            type: 'object',
            required: ['kind', 'path', 'elementId', 'positionId', 'value'],
            properties: {
                kind: { const: 'sequence.insert' },
                path: crdtPathSchema,
                elementId: stringSchema,
                positionId: stringSchema,
                value: anySchema
            },
            additionalProperties: false
        },
        {
            type: 'object',
            required: ['kind', 'path', 'elementId', 'observedUpdateIds'],
            properties: {
                kind: { const: 'sequence.delete' },
                path: crdtPathSchema,
                elementId: stringSchema,
                observedUpdateIds: crdtUpdateIdArraySchema
            },
            additionalProperties: false
        },
        {
            type: 'object',
            required: ['kind', 'path', 'elementId', 'positionId', 'observedUpdateIds'],
            properties: {
                kind: { const: 'sequence.move' },
                path: crdtPathSchema,
                elementId: stringSchema,
                positionId: stringSchema,
                observedUpdateIds: crdtUpdateIdArraySchema
            },
            additionalProperties: false
        },
        {
            type: 'object',
            required: ['kind', 'path', 'delta'],
            properties: {
                kind: { const: 'counter.add' },
                path: crdtPathSchema,
                delta: numberSchema
            },
            additionalProperties: false
        },
        {
            type: 'object',
            required: ['kind', 'path', 'value'],
            properties: {
                kind: { const: 'number.min' },
                path: crdtPathSchema,
                value: numberSchema
            },
            additionalProperties: false
        },
        {
            type: 'object',
            required: ['kind', 'path', 'value'],
            properties: {
                kind: { const: 'number.max' },
                path: crdtPathSchema,
                value: numberSchema
            },
            additionalProperties: false
        }
    ]
};
const crdtOperationBatchSchema: JsonSchema = {
    type: 'object',
    required: ['kind', 'operations'],
    properties: {
        kind: { const: 'batch' },
        operations: {
            type: 'array',
            minItems: 1,
            items: crdtOperationSchema
        },
        operationGroupId: stringSchema,
        metadata: recordSchema
    },
    additionalProperties: false
};
const crdtOperationArraySchema: JsonSchema = {
    type: 'array',
    items: crdtOperationSchema
};
const crdtPoliciesSchema: JsonSchema = {
    type: 'array',
    items: recordSchema
};
const crdtWaitConditionSchema: JsonSchema = {
    type: 'object',
    required: ['source', 'operator'],
    properties: {
        source: { type: 'string', enum: ['value', 'health'] },
        path: stringSchema,
        operator: crdtWaitOperatorSchema,
        expected: anySchema
    },
    additionalProperties: false
};

const commandRoomProperties = {
    roomId: stringSchema,
    applicationId: stringSchema,
    workspaceId: stringSchema,
    scope: recordSchema,
    roomRef: recordSchema
};

const directorRelayConfigProperties = {
    handle: stringSchema,
    topicId: stringSchema,
    intentTypeId: stringSchema,
    outputTypeId: stringSchema,
    heartbeatTypeId: stringSchema,
    snapshotTypeId: stringSchema,
    syncRequestTypeId: stringSchema,
    heartbeatIntervalMs: { type: 'integer', minimum: 0 },
    snapshotIntervalMs: { type: 'integer', minimum: 0 },
    snapshot: anySchema
};
const crdtWaitSyncSchema: JsonSchema = {
    oneOf: [
        { const: false },
        {
            type: 'object',
            properties: {
                reason: stringSchema,
                transport: crdtTransportSchema
            },
            additionalProperties: false
        }
    ]
};

const httpRequestSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.httpRequest, {
    url: stringSchema,
    path: stringSchema,
    method: stringSchema,
    headers: stringRecordSchema,
    body: anySchema,
    credentials: { type: 'string', enum: ['omit', 'same-origin', 'include'] },
    mode: { type: 'string', enum: ['cors', 'navigate', 'no-cors', 'same-origin'] }
});

const httpResponseSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.httpResponse, {
    body: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.httpResponseBody },
    maxBodyChars: integerSchema,
    acceptedStatusCodes: {
        type: 'array',
        minItems: 1,
        items: { type: 'integer', minimum: 100, maximum: 599 }
    }
});

const waitMatchSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.waitMatch, {
    kind: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.waitMatchKind },
    topic: stringSchema,
    commandId: stringSchema,
    connection: stringSchema,
    transport: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.waitMatchTransport },
    severity: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.waitMatchSeverity },
    payloadPath: stringSchema,
    payloadFields: { type: 'object', additionalProperties: anySchema },
    equals: anySchema,
    contains: stringSchema,
    exists: booleanSchema,
    sinceEpochMs: { type: 'integer', minimum: 0 },
    sinceCommandIdPrefix: stringSchema,
    payloadMinimums: {
        type: 'object',
        additionalProperties: {
            oneOf: [{ type: 'number' }, { type: 'string', pattern: WAIT_TIMEOUT_FROM_PATTERN_SOURCE }]
        }
    }
});

/** The WS and RTC waits' count: an exact non-negative integer, or a range naming `min`, `max` or both. */
const waitCountSchema: JsonSchema = {
    oneOf: [
        { type: 'integer', minimum: 0 },
        {
            type: 'object',
            required: ['min'],
            properties: { min: { type: 'integer', minimum: 0 }, max: { type: 'integer', minimum: 0 } },
            additionalProperties: false
        },
        {
            type: 'object',
            required: ['max'],
            properties: { max: { type: 'integer', minimum: 0 } },
            additionalProperties: false
        }
    ]
};

const assertOperatorSchema: JsonSchema = {
    type: 'string',
    enum: RALLAR_BLACK_BOX_ASSERT_OPERATORS.filter((operator) => operator !== 'equals')
};

const parallelGroupSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.parallelGroup, {
    groupId: stringSchema,
    label: stringSchema,
    commands: {
        type: 'array',
        minItems: 1,
        items: recursiveCommandSchema
    },
    metadata: recordSchema
});

const loopThresholdsSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.loopThresholds, {
    minAchievedRateHz: { type: 'number', minimum: 0 },
    maxAverageStartDriftMs: { type: 'number', minimum: 0 },
    maxStartDriftMs: { type: 'number', minimum: 0 },
    maxJitterMs: { type: 'number', minimum: 0 },
    minSendSuccessRatio: { type: 'number', minimum: 0, maximum: 1 },
    failOnBackpressure: booleanSchema
});

const messagesCarrierSchema: JsonSchema = {
    type: 'string',
    enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesCarrier
};
const messagesReliabilitySchema: JsonSchema = {
    type: 'string',
    enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesReliability
};
const messagesScopeSchema: JsonSchema = { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesScope };
const messagesAckSchema: JsonSchema = { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesAck };
const messagesRecipientPeersSchema: JsonSchema = {
    type: 'array',
    items: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesRecipientPeer },
    minItems: 1,
    maxItems: 2
};
const messagesReplaySchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.messagesReplay, {
    handleId: stringSchema,
    carrier: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesCarrierLeg }
});
/** Exactly one form: `absolute`, or `aboveCurrentBy` the sender's room version at send time. */
const messagesSnapshotFloorSchema: JsonSchema = {
    oneOf: RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.messagesSnapshotFloor.optional.map((field) => ({
        type: 'object',
        required: [field],
        properties: { [field]: { type: 'integer', minimum: 1 } },
        additionalProperties: false
    }))
};
const messagesQosSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.messagesQos, {
    ack: strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.messagesQosAck, {
        algo: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesQosAckAlgo }
    })
});
/** Every field an integer within its limits; the page decodes the policy the product validates. */
const messagesPublicationSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.messagesPublication, {
    cadenceMs: toPositiveIntegerSchema(AL_PUBLICATION_POLICY_LIMITS.maxCadenceMs),
    retainNewest: toPositiveIntegerSchema(AL_PUBLICATION_POLICY_LIMITS.maxRetainNewest),
    drain: strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.messagesPublicationDrain, {
        messages: toPositiveIntegerSchema(AL_PUBLICATION_POLICY_LIMITS.maxDrainMessages),
        bytes: {
            type: 'integer',
            minimum: AL_PUBLICATION_POLICY_LIMITS.minDrainBytes,
            maximum: AL_PUBLICATION_POLICY_LIMITS.maxDrainBytes
        }
    })
});
const faultMatchSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.faultMatch, {
    controlType: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.faultControlType },
    typeId: stringSchema,
    msgId: stringSchema
});
const faultDelayActionSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.faultDelayAction, {
    delayMs: numberSchema
});
const faultLossActionSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.faultLossAction, {
    loss: strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.faultLoss, {
        ratio: { type: 'number', exclusiveMinimum: 0, maximum: 1 },
        seed: integerSchema
    })
});
const faultJitterActionSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.faultJitterAction, {
    jitter: strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.faultJitter, {
        minDelayMs: { type: 'integer', minimum: 0 },
        maxDelayMs: { type: 'integer', minimum: 0 },
        seed: integerSchema
    })
});
const faultActionSchema: JsonSchema = {
    oneOf: [
        { type: 'string', enum: ['drop', 'not-ready', 'backpressure'] },
        faultDelayActionSchema,
        faultLossActionSchema,
        faultJitterActionSchema
    ]
};
const faultForgedPrincipalSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.faultForgedPrincipal, {
    principal: nonEmptyStringSchema
});
const faultRewriteActionSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.faultRewriteAction, {
    rewrite: {
        oneOf: [
            { const: 'strip-proof' },
            strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.faultForgedSender, {
                forgeSender: faultForgedPrincipalSchema
            }),
            strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.faultForgedUnsignedSender, {
                forgeUnsignedSender: faultForgedPrincipalSchema
            })
        ]
    }
});
const rtcFaultActionSchema: JsonSchema = {
    oneOf: [{ type: 'string', enum: ['drop', 'backpressure'] }, faultRewriteActionSchema, faultLossActionSchema]
};
const faultRemainingSchema: JsonSchema = { oneOf: [numberSchema, { const: 'until-cleared' }] };
const storageFaultMatchSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.storageFaultMatch, {
    owner: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.storageFaultOwner },
    kind: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.storageFaultKind }
});
const storageFaultActionSchema: JsonSchema = {
    oneOf: [
        { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.storageFaultAction },
        faultDelayActionSchema
    ]
};

/** A transport or storage fault matches frames or operations and counts them down, so both fields are required. */
function toMatchedFaultSchema(properties: CommandPropertySchemas<'fault.inject'>): JsonSchema {
    return {
        ...strictCommandSchema('fault.inject', properties),
        required: ['kind', ...RALLAR_BLACK_BOX_COMMAND_FIELDS['fault.inject'].required, 'match', 'remaining']
    };
}

/** The page's one product socket: no frame to match and no count, so neither field is allowed. */
const productSocketFaultSchema: JsonSchema = {
    type: 'object',
    required: ['kind', ...RALLAR_BLACK_BOX_COMMAND_FIELDS['fault.inject'].required],
    properties: {
        ...commandBaseProperties('fault.inject'),
        faultId: stringSchema,
        carrier: { const: 'product-socket' },
        action: {
            oneOf: [
                { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.productSocketFaultAction },
                strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.productSocketWithholdAction, {
                    withholdReceived: nonEmptyStringSchema
                })
            ]
        }
    },
    additionalProperties: false
};

function toPositiveIntegerSchema(maximum: number): JsonSchema {
    return { type: 'integer', minimum: 1, maximum };
}

/**
 * An ordinary send requires its carrier, type and payload; a replay names `replayOnCarrier` instead. The control
 * validator and the page decoder refuse a replay that also names an ordinary send field.
 */
function toMessagesSendSchema(schema: JsonSchema): JsonSchema {
    return {
        ...schema,
        required: ['kind'],
        requiredAnyOf: RALLAR_BLACK_BOX_COMMAND_FIELDS['messages.send'].required.map((field) => ({
            properties: [field, 'replayOnCarrier'],
            message: `messages.send requires ${field}, unless it is a replay naming replayOnCarrier.`
        }))
    };
}

const COMMAND_SCHEMAS: Readonly<Record<RallarBlackBoxTestCommandKind, JsonSchema>> = {
    configure: strictCommandSchema('configure', {
        config: configSchema
    }),
    'recipe.load': strictCommandSchema('recipe.load', {
        recipe: inlineRecipeSchema
    }),
    'recipe.run': strictCommandSchema('recipe.run', {
        eventHistory: eventHistorySchema,
        rtcCaptureMode: rtcCaptureModeSchema,
        expectedRecipeBodyId: { type: 'string' },
        recipe: inlineRecipeSchema
    }),
    'recipe.cancel': strictCommandSchema('recipe.cancel', {
        reason: stringSchema,
        targetCommandId: stringSchema
    }),
    loop: strictCommandSchema('loop', {
        commands: {
            type: 'array',
            minItems: 1,
            items: recursiveCommandSchema
        },
        count: {
            type: 'integer',
            minimum: 1,
            maximum: RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS.maxLoopCount
        },
        durationMs: {
            type: 'integer',
            minimum: 1,
            maximum: RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS.maxLoopDurationMs
        },
        intervalMs: { type: 'integer', minimum: 0 },
        delayMs: { type: 'integer', minimum: 0 },
        continueOnFailure: booleanSchema,
        until: { const: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.loopUntil[0] },
        backoffMultiplier: { type: 'number', minimum: 1 },
        maxCommands: {
            type: 'integer',
            minimum: 1,
            maximum: RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS.maxExpandedCommands
        },
        thresholds: loopThresholdsSchema,
        clockFrom: nonEmptyStringSchema
    }),
    parallel: strictCommandSchema('parallel', {
        groups: {
            type: 'array',
            minItems: 1,
            items: parallelGroupSchema
        },
        maxConcurrency: {
            type: 'integer',
            minimum: 1,
            maximum: RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS.maxParallelConcurrency
        },
        failFast: booleanSchema,
        continueOnFailure: booleanSchema
    }),
    wait: {
        ...strictCommandSchema('wait', {
            match: waitMatchSchema,
            absent: { const: true },
            timeoutFrom: { type: 'string', pattern: WAIT_TIMEOUT_FROM_PATTERN_SOURCE },
            count: waitCountSchema
        }),
        exclusiveOf: [{ properties: ['absent', 'count'], message: 'A wait takes either absent or count, not both.' }]
    },
    assert: {
        properties: { kind: { const: 'assert' } },
        oneOf: [
            {
                type: 'object',
                required: ['kind', 'source', 'operator'],
                properties: {
                    ...commandBaseProperties('assert'),
                    source: nonEmptyStringSchema,
                    operator: assertOperatorSchema,
                    expected: anySchema
                },
                additionalProperties: false
            },
            {
                type: 'object',
                required: ['kind', 'source', 'operator', 'expected'],
                properties: {
                    ...commandBaseProperties('assert'),
                    source: nonEmptyStringSchema,
                    operator: { const: 'equals' },
                    expected: anySchema
                },
                additionalProperties: false
            },
            {
                type: 'object',
                required: ['kind', 'source', 'operator', 'comparisonSource'],
                properties: {
                    ...commandBaseProperties('assert'),
                    source: nonEmptyStringSchema,
                    operator: { enum: [...RALLAR_BLACK_BOX_ASSERT_COMPARISON_OPERATORS] },
                    comparisonSource: nonEmptyStringSchema
                },
                additionalProperties: false
            }
        ]
    },
    barrier: strictCommandSchema('barrier', {
        barrierId: stringSchema,
        runOnFailure: booleanSchema,
        timeoutMs: { type: 'integer', minimum: 1 },
        participants: { type: 'array', minItems: 1, items: stringSchema }
    }),
    'rtc.connect': strictCommandSchema('rtc.connect', {
        connection: stringSchema,
        actor: stringSchema,
        roomId: stringSchema,
        applicationId: stringSchema,
        workspaceId: stringSchema,
        scope: recordSchema,
        roomRef: recordSchema,
        minSnapshotVersion: numberSchema,
        transport: rtcConnectTransportSchema,
        rallar: rallarConnectionSchema,
        readiness: rtcConnectReadinessSchema
    }),
    'rtc.send': strictCommandSchema('rtc.send', {
        connection: stringSchema,
        send: anySchema,
        applicationId: stringSchema,
        workspaceId: stringSchema,
        scope: recordSchema,
        roomRef: recordSchema,
        minSnapshotVersion: numberSchema,
        transport: rtcTransportSchema,
        observe: rtcSendObserveSchema
    }),
    'rtc.stream': {
        ...strictCommandSchema('rtc.stream', {
            connection: stringSchema,
            actor: stringSchema,
            roomId: stringSchema,
            applicationId: stringSchema,
            workspaceId: stringSchema,
            scope: recordSchema,
            roomRef: recordSchema,
            minSnapshotVersion: numberSchema,
            transport: rtcTransportSchema,
            send: anySchema,
            count: { type: 'integer', minimum: 1 },
            durationMs: {
                type: 'integer',
                minimum: 1,
                maximum: RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS.maxLoopDurationMs
            },
            intervalMs: { type: 'integer', minimum: 1 },
            rateHz: { type: 'number', exclusiveMinimum: 0 },
            maxInFlight: { type: 'integer', minimum: 1 },
            drainTimeoutMs: { type: 'integer', minimum: 0 },
            continueOnSendFailure: booleanSchema,
            progressEveryMs: { type: 'integer', minimum: 1 },
            sampleEvery: { type: 'integer', minimum: 1 },
            thresholds: rtcStreamThresholdsSchema
        }),
        requiredAnyOf: [
            {
                properties: ['count', 'durationMs'],
                message: 'rtc.stream requires count or durationMs.'
            },
            {
                properties: ['intervalMs', 'rateHz'],
                message: 'rtc.stream requires intervalMs or rateHz.'
            }
        ]
    },
    'messages.send': toMessagesSendSchema(strictCommandSchema('messages.send', {
        connection: stringSchema,
        carrier: messagesCarrierSchema,
        typeId: stringSchema,
        topicId: stringSchema,
        payload: anySchema,
        purpose: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesPurpose },
        publication: messagesPublicationSchema,
        roomRef: recordSchema,
        scope: messagesScopeSchema,
        principalId: stringSchema,
        recipientPeers: messagesRecipientPeersSchema,
        exceptPeers: messagesRecipientPeersSchema,
        recipientPrincipalIds: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 256 },
        ownership: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesOwnership },
        resourceId: stringSchema,
        reliability: messagesReliabilitySchema,
        ack: messagesAckSchema,
        durability: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesDurability },
        onStorageUnavailable: {
            type: 'string',
            enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesOnStorageUnavailable
        },
        ttlMs: { type: 'integer', minimum: 0 },
        orderingKey: stringSchema,
        seq: numberSchema,
        handleId: stringSchema,
        minSnapshotVersion: messagesSnapshotFloorSchema,
        qos: messagesQosSchema,
        maxRepairs: { type: 'integer', minimum: 1 },
        supersedenceKey: stringSchema,
        toPeer: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesToPeer },
        observe: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesSendObserve },
        replayOnCarrier: messagesReplaySchema
    })),
    'messages.observe': strictCommandSchema('messages.observe', {
        connection: stringSchema,
        handleId: stringSchema,
        state: { type: 'array', items: stringSchema }
    }),
    'messages.cancel': strictCommandSchema('messages.cancel', {
        connection: stringSchema,
        handleId: stringSchema
    }),
    'messages.received': strictCommandSchema('messages.received', {
        connection: stringSchema,
        typeId: stringSchema,
        msgId: stringSchema,
        count: { type: 'integer', minimum: 0 },
        absent: booleanSchema,
        ascendingBy: nonEmptyStringSchema,
        stallMs: { type: 'integer', minimum: 1 },
        ageFrom: nonEmptyStringSchema,
        clockFrom: nonEmptyStringSchema,
        windowMs: { type: 'integer', minimum: 0 }
    }),
    'messages.receipts': strictCommandSchema('messages.receipts', {
        connection: stringSchema,
        handleId: stringSchema
    }),
    'messages.control': strictCommandSchema('messages.control', {
        connection: stringSchema,
        carrier: { type: 'string', enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesCarrierLeg },
        typeId: stringSchema,
        msgId: stringSchema,
        ackedMsgId: stringSchema,
        toPeerId: stringSchema,
        logicalRecipientPeerId: stringSchema
    }),
    'messages.awaitReply': strictCommandSchema('messages.awaitReply', {
        connection: stringSchema,
        handleId: stringSchema,
        timeoutMs: { type: 'integer', minimum: 0 }
    }),
    'messages.reply': strictCommandSchema('messages.reply', {
        connection: stringSchema,
        typeId: stringSchema,
        index: { type: 'integer', minimum: 1 },
        payload: anySchema,
        handleId: stringSchema
    }),
    'messages.subscribe': strictCommandSchema('messages.subscribe', {
        connection: stringSchema,
        subscriptionId: stringSchema
    }),
    'messages.unsubscribe': strictCommandSchema('messages.unsubscribe', {
        connection: stringSchema,
        subscriptionId: stringSchema
    }),
    'messages.subscriptions': strictCommandSchema('messages.subscriptions', {
        connection: stringSchema
    }),
    'fault.inject': {
        oneOf: [
            ...['ws', 'rtc'].map((carrier) =>
                toMatchedFaultSchema({
                    faultId: stringSchema,
                    carrier: { const: carrier },
                    match: faultMatchSchema,
                    action: carrier === 'ws' ? faultActionSchema : rtcFaultActionSchema,
                    remaining: faultRemainingSchema
                })
            ),
            toMatchedFaultSchema({
                faultId: stringSchema,
                carrier: { const: 'storage' },
                match: storageFaultMatchSchema,
                action: storageFaultActionSchema,
                remaining: faultRemainingSchema
            }),
            productSocketFaultSchema
        ]
    },
    'storage.counters': strictCommandSchema('storage.counters', {
        reset: booleanSchema
    }),
    'agent.reload': strictCommandSchema('agent.reload', {
        readyTimeoutMs: { type: 'integer', minimum: 0 }
    }),
    'ws.open': strictCommandSchema('ws.open', {
        connection: stringSchema,
        url: stringSchema,
        protocols: {
            oneOf: [
                stringSchema,
                { type: 'array', items: stringSchema }
            ]
        },
        headers: stringRecordSchema
    }),
    'ws.send': strictCommandSchema('ws.send', {
        connection: stringSchema,
        data: anySchema
    }),
    'ws.close': strictCommandSchema('ws.close', {
        connection: stringSchema,
        code: integerSchema,
        reason: stringSchema
    }),
    'http.request': strictCommandSchema('http.request', {
        request: httpRequestSchema,
        response: httpResponseSchema
    }),
    'crdt.open': strictCommandSchema('crdt.open', {
        rallar: rallarConnectionSchema,
        handle: stringSchema,
        name: stringSchema,
        applicationId: stringSchema,
        workspaceId: stringSchema,
        documentId: stringSchema,
        documentType: stringSchema,
        scope: recordSchema,
        roomRef: recordSchema,
        principalId: stringSchema,
        customScope: stringSchema,
        transport: crdtTransportSchema,
        persist: booleanSchema,
        tabSync: booleanSchema,
        initialValue: anySchema,
        policies: crdtPoliciesSchema,
        validation: recordSchema,
        encryption: recordSchema,
        durableCatchUp: crdtDurableCatchUpSchema
    }),
    'crdt.apply': strictCommandSchema('crdt.apply', {
        handle: stringSchema,
        batch: crdtOperationBatchSchema
    }),
    'crdt.read': strictCommandSchema('crdt.read', {
        handle: stringSchema
    }),
    'crdt.sync': strictCommandSchema('crdt.sync', {
        handle: stringSchema,
        reason: stringSchema,
        transport: crdtTransportSchema
    }),
    'crdt.health': strictCommandSchema('crdt.health', {
        handle: stringSchema
    }),
    'crdt.wait': strictCommandSchema('crdt.wait', {
        handle: stringSchema,
        intervalMs: { type: 'integer', minimum: 0 },
        stableForMs: { type: 'integer', minimum: 0 },
        sync: crdtWaitSyncSchema,
        conditions: {
            type: 'array',
            minItems: 1,
            items: crdtWaitConditionSchema
        }
    }),
    'crdt.undo': strictCommandSchema('crdt.undo', {
        handle: stringSchema,
        targetOperationGroupId: stringSchema,
        operations: crdtOperationArraySchema,
        operationGroupId: stringSchema
    }),
    'crdt.redo': strictCommandSchema('crdt.redo', {
        handle: stringSchema,
        targetOperationGroupId: stringSchema,
        operations: crdtOperationArraySchema,
        operationGroupId: stringSchema
    }),
    'crdt.close': strictCommandSchema('crdt.close', {
        handle: stringSchema
    }),
    'crdt.destroy': strictCommandSchema('crdt.destroy', {
        handle: stringSchema
    }),
    'director.appoint': strictCommandSchema('director.appoint', {
        ...commandRoomProperties,
        heartbeatTtlMs: { type: 'integer', minimum: 1 }
    }),
    'director.resign': strictCommandSchema('director.resign', {
        ...commandRoomProperties
    }),
    'director.status': strictCommandSchema('director.status', {
        ...commandRoomProperties,
        refresh: directorStatusRefreshSchema,
        now: numberSchema
    }),
    'director.relay.start': strictCommandSchema('director.relay.start', {
        ...commandRoomProperties,
        ...directorRelayConfigProperties
    }),
    'director.intent': strictCommandSchema('director.intent', {
        handle: stringSchema,
        intent: anySchema
    }),
    'director.sync.request': strictCommandSchema('director.sync.request', {
        handle: stringSchema,
        payload: anySchema
    }),
    'director.relay.stop': strictCommandSchema('director.relay.stop', {
        handle: stringSchema
    }),
    'formation.command': strictCommandSchema('formation.command', {
        ...commandRoomProperties,
        command: {
            type: 'string',
            enum: RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.formationCommand
        },
        layout: recordSchema,
        landing: { type: 'string', enum: ['apply', 'hold'] },
        reason: stringSchema
    }),
    'formation.readiness': strictCommandSchema('formation.readiness', {
        ...commandRoomProperties
    }),
    'clock.offset': strictCommandSchema('clock.offset', {}),
    'rooms.leave': strictCommandSchema('rooms.leave', {}),
    health: strictCommandSchema('health', {
        includeRtcDiagnostics: booleanSchema
    }),
    stats: strictCommandSchema('stats', {}),
    close: strictCommandSchema('close', { targetCommandId: { type: 'string' } }),
    reset: strictCommandSchema('reset', {})
};
const commandSchema: JsonSchema = {
    oneOf: RALLAR_BLACK_BOX_COMMAND_CAPABILITIES.map((capability) => COMMAND_SCHEMAS[capability.kind])
};
const recipeSchema = strictObjectSchema(RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.recipe, {
    eventHistory: eventHistorySchema,
    rtcCaptureMode: rtcCaptureModeSchema,
    schemaVersion: { const: RALLAR_BLACK_BOX_RECIPE_SCHEMA_VERSION },
    recipeId: stringSchema,
    name: stringSchema,
    description: stringSchema,
    continueOnFailure: booleanSchema,
    metadata: recordSchema,
    commands: {
        type: 'array',
        items: recursiveCommandSchema
    }
});
const commandDefinitions: Readonly<Record<string, JsonSchema>> = { command: commandSchema, recipe: recipeSchema };

export const RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA: JsonSchema = {
    $schema: JSON_SCHEMA_DRAFT,
    $id: `${SCHEMA_BASE_ID}/rallar-bb-test-command.schema.json`,
    $defs: commandDefinitions,
    title: 'Rallar black-box browser-agent command',
    description: 'Command JSON accepted by the SPA runtime and browser control agents.',
    ...commandSchema,
    examples: RALLAR_BLACK_BOX_COMMAND_CAPABILITIES.map((capability) => capability.example)
};

export const RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA: JsonSchema = {
    $schema: JSON_SCHEMA_DRAFT,
    $id: `${SCHEMA_BASE_ID}/rallar-bb-test-recipe.schema.json`,
    $defs: commandDefinitions,
    title: 'Rallar black-box browser-agent recipe',
    description: 'A browser-agent recipe made from rallar-bb-test commands.',
    ...recipeSchema
};

export const RALLAR_BLACK_BOX_CONTROL_COMMAND_ENVELOPE_SCHEMA: JsonSchema = {
    $schema: JSON_SCHEMA_DRAFT,
    $id: `${SCHEMA_BASE_ID}/rallar-bb-test-control-command-envelope.schema.json`,
    title: 'Rallar black-box control command envelope',
    description: 'Server-to-browser control message that dispatches one command to an agent.',
    type: 'object',
    required: ['kind', 'protocolVersion', 'runId', 'commandId', 'command'],
    properties: {
        kind: { const: 'command' },
        protocolVersion: { const: 1 },
        runId: stringSchema,
        agentId: stringSchema,
        commandId: stringSchema,
        command: RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA,
        deadlineEpochMs: integerSchema
    },
    additionalProperties: false
};

export const RALLAR_BLACK_BOX_DISTRIBUTED_RUN_MANIFEST_SCHEMA: JsonSchema = {
    $schema: JSON_SCHEMA_DRAFT,
    $id: `${SCHEMA_BASE_ID}/rallar-bb-test-distributed-run-manifest.schema.json`,
    title: 'Rallar black-box distributed run manifest',
    description: 'Orchestration manifest for running one or more recipes across selected browser agents.',
    type: 'object',
    required: [
        'schemaVersion',
        'distributedRunId',
        'controlRunId',
        'group',
        'recipes',
        'targetPolicy',
        'variables',
        'roleAssignments',
        'ackTimeoutMs',
        'barrier',
        'startMode',
        'groupAssertions',
        'metadata'
    ],
    properties: {
        schemaVersion: { const: 1 },
        distributedRunId: stringSchema,
        controlRunId: stringSchema,
        rtcCaptureMode: rtcCaptureModeSchema,
        eventHistory: eventHistorySchema,
        displayName: stringSchema,
        description: stringSchema,
        group: {
            type: 'object',
            required: ['applicationId', 'workspaceId', 'groupId'],
            properties: {
                applicationId: stringSchema,
                workspaceId: stringSchema,
                groupId: stringSchema
            },
            additionalProperties: false
        },
        recipes: {
            type: 'array',
            items: {
                type: 'object',
                required: ['recipeId', 'variables'],
                properties: {
                    recipeId: stringSchema,
                    role: stringSchema,
                    profile: stringSchema,
                    recipe: RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA,
                    variables: recordSchema
                },
                additionalProperties: false
            }
        },
        targetPolicy: {
            type: 'object',
            required: ['mode'],
            properties: {
                mode: {
                    type: 'string',
                    enum: RALLAR_BLACK_BOX_DISTRIBUTED_TARGET_POLICY_MODES
                },
                expectedParticipantCount: { type: 'integer', minimum: 1 },
                agentIds: { type: 'array', items: stringSchema },
                roles: {
                    type: 'object',
                    additionalProperties: {
                        type: 'array',
                        items: stringSchema
                    }
                }
            },
            additionalProperties: false
        },
        variables: recordSchema,
        roleAssignments: {
            type: 'array',
            items: {
                type: 'object',
                required: ['role', 'agentId', 'recipeIds', 'variables'],
                properties: {
                    role: stringSchema,
                    agentId: stringSchema,
                    recipeIds: { type: 'array', items: stringSchema },
                    variables: recordSchema
                },
                additionalProperties: false
            }
        },
        roleAssignmentPolicy: {
            type: 'object',
            required: ['mode', 'pattern', 'orderBy'],
            properties: {
                mode: {
                    type: 'string',
                    enum: RALLAR_BLACK_BOX_DISTRIBUTED_ROLE_ASSIGNMENT_POLICY_MODES
                },
                pattern: {
                    type: 'string',
                    enum: RALLAR_BLACK_BOX_DISTRIBUTED_ROLE_PATTERNS
                },
                orderBy: {
                    type: 'string',
                    enum: RALLAR_BLACK_BOX_DISTRIBUTED_ROLE_ASSIGNMENT_ORDERINGS
                }
            },
            additionalProperties: false
        },
        ackTimeoutMs: { type: 'integer', minimum: 1 },
        barrier: {
            type: 'object',
            required: ['enabled'],
            properties: {
                enabled: booleanSchema,
                timeoutMs: { type: 'integer', minimum: 1 }
            },
            additionalProperties: false
        },
        startMode: {
            type: 'string',
            enum: RALLAR_BLACK_BOX_DISTRIBUTED_START_MODES
        },
        startDeadlineEpochMs: integerSchema,
        groupAssertions: RALLAR_BLACK_BOX_GROUP_ASSERTIONS_SCHEMA,
        metadata: recordSchema
    },
    additionalProperties: false
};

export const RALLAR_BLACK_BOX_SCHEMA_CATALOG = {
    schemaVersion: RALLAR_BLACK_BOX_SCHEMA_VERSION,
    command: RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA,
    recipe: RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA,
    controlCommandEnvelope: RALLAR_BLACK_BOX_CONTROL_COMMAND_ENVELOPE_SCHEMA,
    distributedRunManifest: RALLAR_BLACK_BOX_DISTRIBUTED_RUN_MANIFEST_SCHEMA
} as const;
