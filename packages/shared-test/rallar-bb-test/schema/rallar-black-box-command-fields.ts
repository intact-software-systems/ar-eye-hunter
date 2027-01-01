import { AL_DURABILITY_ALGOS } from '@shared/al-contracts/al-policy.ts';
import { AL_CHANNEL_PURPOSES } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';
import {
    INDEXED_DB_OPERATION_KINDS,
    INDEXED_DB_OPERATION_OWNERS
} from '@shared/persistence/indexed-db-operation-observer.ts';

import type { RallarBlackBoxTestCommandKind } from '../rallar-black-box-test-contracts.ts';

export interface RallarBlackBoxCommandFieldSet {
    readonly required: readonly string[];
    readonly optional: readonly string[];
}

export type RallarBlackBoxCommandFieldName<FieldSet extends RallarBlackBoxCommandFieldSet> =
    | FieldSet['required'][number]
    | FieldSet['optional'][number];

export const RALLAR_BLACK_BOX_COMMAND_BASE_FIELDS = [
    'commandId',
    'label',
    'timeoutMs',
    'deadlineEpochMs',
    'metadata'
] as const;

export const RALLAR_BLACK_BOX_COMMAND_FIELDS = {
    configure: { required: ['config'], optional: [] },
    'recipe.load': { required: ['recipe'], optional: [] },
    'recipe.run': { required: [], optional: ['recipe', 'rtcCaptureMode', 'eventHistory', 'expectedRecipeBodyId'] },
    'recipe.cancel': { required: [], optional: ['reason', 'targetCommandId'] },
    loop: {
        required: ['commands'],
        optional: [
            'count',
            'durationMs',
            'intervalMs',
            'delayMs',
            'continueOnFailure',
            'until',
            'backoffMultiplier',
            'maxCommands',
            'thresholds',
            'clockFrom'
        ]
    },
    parallel: { required: ['groups'], optional: ['maxConcurrency', 'failFast', 'continueOnFailure'] },
    wait: { required: ['match'], optional: ['absent', 'timeoutFrom', 'count'] },
    assert: { required: ['source', 'operator'], optional: ['expected', 'comparisonSource'] },
    barrier: { required: ['barrierId', 'timeoutMs'], optional: ['participants', 'runOnFailure'] },
    'rtc.connect': {
        required: [],
        optional: [
            'connection',
            'actor',
            'roomId',
            'applicationId',
            'workspaceId',
            'scope',
            'roomRef',
            'minSnapshotVersion',
            'transport',
            'rallar',
            'readiness'
        ]
    },
    'rtc.send': {
        required: [],
        optional: [
            'connection',
            'send',
            'applicationId',
            'workspaceId',
            'scope',
            'roomRef',
            'minSnapshotVersion',
            'transport',
            'observe'
        ]
    },
    'rtc.stream': {
        required: ['send'],
        optional: [
            'connection',
            'actor',
            'roomId',
            'applicationId',
            'workspaceId',
            'scope',
            'roomRef',
            'minSnapshotVersion',
            'transport',
            'count',
            'durationMs',
            'intervalMs',
            'rateHz',
            'maxInFlight',
            'drainTimeoutMs',
            'continueOnSendFailure',
            'progressEveryMs',
            'sampleEvery',
            'thresholds'
        ]
    },
    'messages.send': {
        required: ['carrier', 'typeId', 'payload'],
        optional: [
            'connection',
            'topicId',
            'purpose',
            'publication',
            'roomRef',
            'scope',
            'principalId',
            'recipientPeers',
            'exceptPeers',
            'recipientPrincipalIds',
            'ownership',
            'resourceId',
            'reliability',
            'ack',
            'durability',
            'onStorageUnavailable',
            'ttlMs',
            'orderingKey',
            'seq',
            'handleId',
            'minSnapshotVersion',
            'qos',
            'maxRepairs',
            'supersedenceKey',
            'toPeer',
            'observe',
            'replayOnCarrier'
        ]
    },
    'messages.observe': { required: ['handleId', 'state'], optional: ['connection'] },
    'messages.cancel': { required: ['handleId'], optional: ['connection'] },
    'messages.received': {
        required: ['typeId', 'count', 'windowMs'],
        optional: ['connection', 'msgId', 'absent', 'ascendingBy', 'stallMs', 'ageFrom', 'clockFrom']
    },
    'messages.receipts': { required: ['handleId'], optional: ['connection'] },
    'messages.control': {
        required: ['carrier', 'typeId', 'msgId', 'ackedMsgId', 'toPeerId'],
        optional: ['connection', 'logicalRecipientPeerId']
    },
    'messages.awaitReply': { required: ['handleId', 'timeoutMs'], optional: ['connection'] },
    'messages.reply': { required: ['typeId', 'index', 'payload', 'handleId'], optional: ['connection'] },
    'messages.subscribe': { required: ['subscriptionId'], optional: ['connection'] },
    'messages.unsubscribe': { required: ['subscriptionId'], optional: ['connection'] },
    'messages.subscriptions': { required: [], optional: ['connection'] },
    /** A transport or storage fault also requires `match` and `remaining`; a product-socket fault names neither. */
    'fault.inject': { required: ['faultId', 'carrier', 'action'], optional: ['match', 'remaining'] },
    'storage.counters': { required: [], optional: ['reset'] },
    'agent.reload': { required: ['readyTimeoutMs'], optional: [] },
    'ws.open': { required: [], optional: ['connection', 'url', 'protocols', 'headers'] },
    'ws.send': { required: ['data'], optional: ['connection'] },
    'ws.close': { required: [], optional: ['connection', 'code', 'reason'] },
    'http.request': { required: ['request'], optional: ['response'] },
    'clock.offset': { required: [], optional: [] },
    'crdt.open': {
        required: ['name'],
        optional: [
            'rallar',
            'handle',
            'applicationId',
            'workspaceId',
            'documentId',
            'documentType',
            'scope',
            'roomRef',
            'principalId',
            'customScope',
            'transport',
            'persist',
            'tabSync',
            'initialValue',
            'policies',
            'validation',
            'encryption',
            'durableCatchUp'
        ]
    },
    'crdt.apply': { required: ['handle', 'batch'], optional: [] },
    'crdt.read': { required: ['handle'], optional: [] },
    'crdt.sync': { required: ['handle'], optional: ['reason', 'transport'] },
    'crdt.health': { required: ['handle'], optional: [] },
    'crdt.wait': { required: ['handle', 'conditions'], optional: ['intervalMs', 'stableForMs', 'sync'] },
    'crdt.undo': { required: ['handle', 'targetOperationGroupId', 'operations'], optional: ['operationGroupId'] },
    'crdt.redo': { required: ['handle', 'targetOperationGroupId', 'operations'], optional: ['operationGroupId'] },
    'crdt.close': { required: ['handle'], optional: [] },
    'crdt.destroy': { required: ['handle'], optional: [] },
    'director.appoint': {
        required: [],
        optional: ['roomId', 'applicationId', 'workspaceId', 'scope', 'roomRef', 'heartbeatTtlMs']
    },
    'director.resign': { required: [], optional: ['roomId', 'applicationId', 'workspaceId', 'scope', 'roomRef'] },
    'director.status': {
        required: [],
        optional: ['roomId', 'applicationId', 'workspaceId', 'scope', 'roomRef', 'refresh', 'now']
    },
    'director.relay.start': {
        required: ['handle', 'intentTypeId', 'outputTypeId'],
        optional: [
            'roomId',
            'applicationId',
            'workspaceId',
            'scope',
            'roomRef',
            'topicId',
            'heartbeatTypeId',
            'snapshotTypeId',
            'syncRequestTypeId',
            'heartbeatIntervalMs',
            'snapshotIntervalMs',
            'snapshot'
        ]
    },
    'director.intent': { required: ['handle', 'intent'], optional: [] },
    'director.sync.request': { required: ['handle'], optional: ['payload'] },
    'director.relay.stop': { required: ['handle'], optional: [] },
    'formation.command': {
        required: ['command'],
        optional: ['roomId', 'applicationId', 'workspaceId', 'scope', 'roomRef', 'layout', 'landing', 'reason']
    },
    'formation.readiness': { required: [], optional: ['roomId', 'applicationId', 'workspaceId', 'scope', 'roomRef'] },
    'rooms.leave': { required: [], optional: [] },
    health: { required: [], optional: ['includeRtcDiagnostics'] },
    stats: { required: [], optional: [] },
    close: { required: [], optional: ['targetCommandId'] },
    reset: { required: [], optional: [] }
} as const satisfies Readonly<Record<RallarBlackBoxTestCommandKind, RallarBlackBoxCommandFieldSet>>;

export const RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS = {
    recipe: {
        required: ['schemaVersion', 'recipeId', 'commands'],
        optional: ['name', 'description', 'continueOnFailure', 'metadata', 'rtcCaptureMode', 'eventHistory']
    },
    parallelGroup: { required: ['commands'], optional: ['groupId', 'label', 'metadata'] },
    loopThresholds: {
        required: [],
        optional: [
            'minAchievedRateHz',
            'maxAverageStartDriftMs',
            'maxStartDriftMs',
            'maxJitterMs',
            'minSendSuccessRatio',
            'failOnBackpressure'
        ]
    },
    waitMatch: {
        required: [],
        optional: [
            'kind',
            'topic',
            'commandId',
            'connection',
            'transport',
            'severity',
            'payloadPath',
            'payloadFields',
            'equals',
            'contains',
            'exists',
            'sinceEpochMs',
            'sinceCommandIdPrefix',
            'payloadMinimums'
        ]
    },
    rtcConnectReadiness: { required: [], optional: ['minReadyPeers', 'timeoutMs', 'intervalMs'] },
    rtcStreamThresholds: {
        required: [],
        optional: [
            'minSendSuccessRatio',
            'maxDroppedFrames',
            'maxBackpressureCount',
            'maxP95SendDurationMs',
            'maxP99SendDurationMs',
            'maxAverageStartDriftMs',
            'maxStartDriftMs',
            'maxJitterMs'
        ]
    },
    httpRequest: { required: [], optional: ['url', 'path', 'method', 'headers', 'body', 'credentials', 'mode'] },
    httpResponse: { required: [], optional: ['body', 'maxBodyChars', 'acceptedStatusCodes'] },
    faultMatch: { required: [], optional: ['controlType', 'typeId', 'msgId'] },
    faultDelayAction: { required: ['delayMs'], optional: [] },
    faultLossAction: { required: ['loss'], optional: [] },
    faultLoss: { required: ['ratio', 'seed'], optional: [] },
    faultJitterAction: { required: ['jitter'], optional: [] },
    faultJitter: { required: ['minDelayMs', 'maxDelayMs', 'seed'], optional: [] },
    faultRewriteAction: { required: ['rewrite'], optional: [] },
    faultForgedSender: { required: ['forgeSender'], optional: [] },
    faultForgedUnsignedSender: { required: ['forgeUnsignedSender'], optional: [] },
    faultForgedPrincipal: { required: ['principal'], optional: [] },
    productSocketWithholdAction: { required: ['withholdReceived'], optional: [] },
    storageFaultMatch: { required: ['owner'], optional: ['kind'] },
    messagesReplay: { required: ['handleId', 'carrier'], optional: [] },
    messagesSnapshotFloor: { required: [], optional: ['absolute', 'aboveCurrentBy'] },
    messagesQos: { required: ['ack'], optional: [] },
    messagesQosAck: { required: ['algo'], optional: [] },
    messagesPublication: { required: ['cadenceMs', 'retainNewest', 'drain'], optional: [] },
    messagesPublicationDrain: { required: ['messages', 'bytes'], optional: [] }
} as const satisfies Readonly<Record<string, RallarBlackBoxCommandFieldSet>>;

type RallarBlackBoxCommandObjectFields = typeof RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS;

/** Threshold fields that must be finite numbers no lower than zero. */
export const RALLAR_BLACK_BOX_COMMAND_NON_NEGATIVE_FIELDS = {
    loopThresholds: ['minAchievedRateHz', 'maxAverageStartDriftMs', 'maxStartDriftMs', 'maxJitterMs'],
    rtcStreamThresholds: [
        'maxDroppedFrames',
        'maxBackpressureCount',
        'maxP95SendDurationMs',
        'maxP99SendDurationMs',
        'maxAverageStartDriftMs',
        'maxStartDriftMs',
        'maxJitterMs'
    ]
} as const satisfies {
    readonly [Name in keyof RallarBlackBoxCommandObjectFields]?: readonly RallarBlackBoxCommandFieldName<
        RallarBlackBoxCommandObjectFields[Name]
    >[];
};

export const RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES = {
    waitMatchKind: ['event', 'diagnostic', 'message', 'stats', 'report', 'result', 'state'],
    waitMatchTransport: ['realtime', 'messages.rtc', 'ws', 'http'],
    waitMatchSeverity: ['debug', 'info', 'warning', 'error'],
    rtcConnectTransport: ['realtime', 'messages.rtc', 'messages.ws'],
    rtcSendTransport: ['realtime', 'messages.rtc'],
    rtcSendObserve: ['rejected'],
    loopUntil: ['first-success'],
    formationCommand: ['plan', 'connect', 'activate', 'reconfigure', 'pause', 'resume', 'reset', 'start'],
    httpResponseBody: ['none', 'text', 'json'],
    messagesCarrier: ['ws', 'rtc', 'rtc-with-ws-fallback'],
    messagesPurpose: AL_CHANNEL_PURPOSES,
    messagesScope: ['room', 'world', 'principal'],
    messagesReliability: ['fast', 'best-effort', 'at-least-once'],
    messagesAck: ['none', 'receiver', 'all-logical-recipients', 'group-leader'],
    messagesDurability: AL_DURABILITY_ALGOS,
    messagesOnStorageUnavailable: ['refuse', 'volatile'],
    messagesQosAckAlgo: ['none', 'hop', 'subtree', 'receiver'],
    /** Roles, not session ids: no session exists when a recipe is written. */
    messagesToPeer: ['server', 'receiver'],
    /** Roles, as `messagesToPeer`: the page resolves each to one session of a fixed audience. */
    messagesRecipientPeer: ['receiver', 'recipient-b'],
    messagesOwnership: ['shared', 'exclusive'],
    messagesSendObserve: ['call-refused'],
    /** One carrier leg: the carrier a replay or a raw control is admitted on. */
    messagesCarrierLeg: ['ws', 'rtc'],
    faultCarrier: ['ws', 'rtc', 'storage', 'product-socket'],
    productSocketFaultAction: ['close', 'reopen', 'receive-all'],
    faultControlType: ['ack', 'nack', 'repair'],
    storageFaultOwner: INDEXED_DB_OPERATION_OWNERS,
    storageFaultKind: INDEXED_DB_OPERATION_KINDS,
    storageFaultAction: ['fail', 'quota']
} as const;
