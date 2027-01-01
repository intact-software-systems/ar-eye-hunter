import type { ALReliability } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { ALAckAlgo, ALDurabilityAlgo, ALOwnershipAlgo } from '@shared/al-contracts/al-policy.ts';
import type { ALPublicationPolicy } from '@shared/al-contracts/publication/al-publication-policy.ts';
import type { ALChannelPurpose } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';
import type { ALDeliveryState } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type {
    IndexedDbOperationKind,
    IndexedDbOperationOwner
} from '@shared/persistence/indexed-db-operation-observer.ts';
import type { ScriptedStorageFault } from '@shared/persistence/storage-fault-port.ts';
import type { ScriptedTransportFault, TransportFaultRewrite } from '@shared/transport-faults/transport-fault-port.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import type { AlmFaultRewrite } from './alm/decode-alm-fault-rewrite.ts';
import type { RallarBlackBoxTestAssertComparisonOperator } from './assert/is-assert-comparison.ts';
import type { WaitForLayout } from './barrier/wait-for-layout.ts';
import type { RecipeEventHistorySelection } from './recipe/validate-recipe-event-history.ts';
import type {
    ResultCaptureIdentity,
    ResultReleaseOutcome,
    ResultReleaseRequest
} from './result-release/result-release-protocol.ts';
import type {
    RallarBlackBoxEventHistory,
    RallarBlackBoxEventHistoryPolicy,
    RallarBlackBoxEventHistorySequence,
    RallarBlackBoxTestConnectionFacts
} from './runtime/event-history.ts';
import type { RuntimeResultHistory } from './runtime/runtime-result-history.ts';
import type { RallarBlackBoxRecipeStats, RallarBlackBoxTestStatsSnapshot } from './runtime/runtime-stats-contracts.ts';

import type {
    BlackBoxRallarCrdtConnectionInput,
    BlackBoxRallarRecipientPeer
} from '../black-box-runner/browser/rallar-browser-runtime/black-box-rallar-operation-contracts.ts';
import type { RallarBlackBoxTestMessagesControlFields } from './alm/rallar-black-box-test-messages-control-fields.ts';
import type { ControlClientIdentity, ControlCommandEnvelope } from './control-protocol.ts';
import type { RecipeCaptureSequence } from './recipe/recipe-capture-sequence.ts';

export type { RallarBlackBoxTestAlmUsage, RallarBlackBoxTestStatsSnapshot } from './runtime/runtime-stats-contracts.ts';

export const RALLAR_BLACK_BOX_TEST_COMMAND_KINDS = [
    'configure',
    'recipe.load',
    'recipe.run',
    'recipe.cancel',
    'loop',
    'parallel',
    'wait',
    'assert',
    'barrier',
    'rtc.connect',
    'rtc.send',
    'rtc.stream',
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
    'agent.reload',
    'ws.open',
    'ws.send',
    'ws.close',
    'http.request',
    'clock.offset',
    'crdt.open',
    'crdt.apply',
    'crdt.read',
    'crdt.sync',
    'crdt.health',
    'crdt.wait',
    'crdt.undo',
    'crdt.redo',
    'crdt.close',
    'crdt.destroy',
    'director.appoint',
    'director.resign',
    'director.status',
    'director.relay.start',
    'director.intent',
    'director.sync.request',
    'director.relay.stop',
    'formation.command',
    'formation.readiness',
    'rooms.leave',
    'health',
    'stats',
    'close',
    'reset'
] as const;

export type RallarBlackBoxTestCommandKind = typeof RALLAR_BLACK_BOX_TEST_COMMAND_KINDS[number];

/** An object a command carries verbatim to the runtime; the boundary decoders narrow it. */
export type RallarBlackBoxTestRecord = Readonly<Record<string, unknown>>;

/** The JSON a command carries as a message payload. */
export type RallarBlackBoxTestJsonValue =
    | RallarBlackBoxTestRecord
    | readonly RallarBlackBoxTestJsonValue[]
    | string
    | number
    | boolean
    | null;

export type RallarBlackBoxTestTransport =
    | 'realtime'
    | 'messages.rtc'
    | 'messages.ws'
    | 'ws'
    | 'http';

export type RallarBlackBoxTestCrdtTransport =
    | 'local-only'
    | 'ws'
    | 'rtc'
    | 'ws-then-rtc'
    | 'rtc-with-ws-fallback';

export type RallarBlackBoxTestSeverity = 'debug' | 'info' | 'warning' | 'error';

export const RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS = {
    maxDepth: 4,
    maxExpandedCommands: 2_000,
    maxParallelConcurrency: 8,
    maxLoopCount: 10_000,
    maxLoopDurationMs: 3_600_000
} as const;

export type RallarBlackBoxTestRuntimeStatus =
    | 'idle'
    | 'configured'
    | 'loaded'
    | 'running'
    | 'completed'
    | 'failed'
    | 'cancelled';

export interface RallarBlackBoxTestConfig {
    /** Omission leaves the runtime’s selected event history unchanged. */
    readonly eventHistory?: RallarBlackBoxEventHistoryPolicy;
    readonly runId?: string;
    readonly agentId?: string;
    readonly environment?: string;
    readonly apiBaseUrl?: string;
    readonly actor?: string;
    readonly sessionId?: string;
    readonly roomId?: string;
    readonly transport?: RallarBlackBoxTestTransport;
    readonly rallar?: RallarBlackBoxTestRecord;
    readonly browser?: RallarBlackBoxTestRecord;
    readonly control?: RallarBlackBoxTestRecord;
    readonly defaults?: RallarBlackBoxTestRecord;
    readonly fleet?: RallarBlackBoxTestRecord;
    readonly redaction?: RallarBlackBoxTestRedactionOptions;
}

export interface RallarBlackBoxTestRedactionOptions {
    readonly keys?: readonly string[];
    readonly keySubstrings?: readonly string[];
    readonly secretValues?: readonly string[];
    readonly replacement?: string;
}

export type RallarBlackBoxTestCommandBase<K extends RallarBlackBoxTestCommandKind> = Readonly<{
    kind: K;
    commandId?: string;
    label?: string;
    deadlineEpochMs?: number;
    timeoutMs?: number;
    metadata?: RallarBlackBoxTestRecord;
}>;

export type RallarBlackBoxTestConfigureCommand =
    & RallarBlackBoxTestCommandBase<'configure'>
    & Readonly<{
        config: RallarBlackBoxTestConfig;
    }>;

export interface RallarBlackBoxTestRecipe {
    readonly eventHistory?: RallarBlackBoxEventHistoryPolicy;
    readonly rtcCaptureMode?: RtcSignalingDiagnostics.CaptureMode;
    readonly schemaVersion: 1;
    readonly recipeId: string;
    readonly name?: string;
    readonly description?: string;
    readonly continueOnFailure?: boolean;
    readonly commands: readonly RallarBlackBoxTestCommand[];
    readonly metadata?: RallarBlackBoxTestRecord;
}

export type RallarBlackBoxTestRecipeLoadCommand =
    & RallarBlackBoxTestCommandBase<'recipe.load'>
    & Readonly<{
        recipe: RallarBlackBoxTestRecipe;
    }>;

export type RallarBlackBoxTestRecipeRunCommand =
    & RallarBlackBoxTestCommandBase<'recipe.run'>
    & Readonly<{
        eventHistory?: RallarBlackBoxEventHistoryPolicy;
        rtcCaptureMode?: RtcSignalingDiagnostics.CaptureMode;
        /** Absent for ordinary latest-loaded execution; when present, bind a bodyless run to this acknowledged load. */
        expectedRecipeBodyId?: string;
        recipe?: RallarBlackBoxTestRecipe;
    }>;

export interface RallarBlackBoxTestLoopThresholds {
    readonly minAchievedRateHz?: number;
    readonly maxAverageStartDriftMs?: number;
    readonly maxStartDriftMs?: number;
    readonly maxJitterMs?: number;
    readonly minSendSuccessRatio?: number;
    readonly failOnBackpressure?: boolean;
}

export type RallarBlackBoxTestRecipeCancelCommand =
    & RallarBlackBoxTestCommandBase<'recipe.cancel'>
    & Readonly<{
        reason?: string;
        /** When present, abort only this still-active, unambiguous top-level invocation. */
        targetCommandId?: string;
    }>;

export type RallarBlackBoxTestLoopCommand =
    & RallarBlackBoxTestCommandBase<'loop'>
    & Readonly<{
        commands: readonly RallarBlackBoxTestCommand[];
        count?: number;
        durationMs?: number;
        intervalMs?: number;
        delayMs?: number;
        continueOnFailure?: boolean;
        until?: 'first-success';
        backoffMultiplier?: number;
        maxCommands?: number;
        thresholds?: RallarBlackBoxTestLoopThresholds;
        /**
         * Without it, `{loop.atEpochMs}` is the agent's own clock. With it, the id of an earlier `clock.offset`, whose
         * offset puts that placeholder on the API's clock; the loop's elapsed time and pacing stay on the agent's.
         */
        clockFrom?: string;
    }>;

export interface RallarBlackBoxTestParallelGroup {
    readonly groupId?: string;
    readonly label?: string;
    readonly commands: readonly RallarBlackBoxTestCommand[];
    readonly metadata?: RallarBlackBoxTestRecord;
}

export type RallarBlackBoxTestParallelCommand =
    & RallarBlackBoxTestCommandBase<'parallel'>
    & Readonly<{
        groups: readonly RallarBlackBoxTestParallelGroup[];
        maxConcurrency?: number;
        failFast?: boolean;
        continueOnFailure?: boolean;
    }>;

export interface RallarBlackBoxTestWaitMatch {
    readonly kind?: RallarBlackBoxTestEventKind;
    readonly topic?: string;
    readonly commandId?: string;
    readonly connection?: string;
    readonly transport?: RallarBlackBoxTestTransport;
    readonly severity?: RallarBlackBoxTestSeverity;
    readonly payloadPath?: string;
    /** Every path must reach its expected JSON value in the same event payload. */
    readonly payloadFields?: Readonly<Record<string, ApiJsonValue>>;
    readonly equals?: ApiJsonValue;
    readonly contains?: string;
    readonly exists?: boolean;
    readonly sinceEpochMs?: number;
    readonly sinceCommandIdPrefix?: string;
    /** Every path must reach its floor, a finite number or one `{resultCache…}` reference, in the same event. */
    readonly payloadMinimums?: Readonly<Record<string, number | string>>;
}

export type RallarBlackBoxTestWaitCommand =
    & RallarBlackBoxTestCommandBase<'wait'>
    & Readonly<{
        match: RallarBlackBoxTestWaitMatch;
        absent?: true;
        /** A `{resultCache…}` epoch the timeout counts from when it precedes the wait's start. */
        timeoutFrom?: string;
        /**
         * Without it, the wait ends at its first match. With it, the wait holds its whole window and then passes only
         * if the matching events number `count` exactly, or fall in its `{min,max}` range: the WS and RTC waits' form.
         * An absence claim takes none.
         */
        count?: RallarBlackBoxTestWaitCount;
    }>;

/** An exact non-negative number of matching events, or a range with either end. */
export type RallarBlackBoxTestWaitCount = number | Readonly<{ min?: number; max?: number; }>;

/**
 * Reports this agent's arrival at `barrierId` to the control server and completes when every participant of the
 * started distributed run has arrived. Absent `participants`: every started target agent. Single-use per control run.
 */
export type RallarBlackBoxTestBarrierCommand =
    & RallarBlackBoxTestCommandBase<'barrier'>
    & Readonly<{
        barrierId: string;
        /** A final recipe barrier also runs on fail-fast before cleanup, preserving the failed command. */
        runOnFailure?: boolean;
        timeoutMs: number;
        participants?: readonly string[];
    }>;

export type RallarBlackBoxTestAssertOperator =
    | 'equals'
    | 'notEquals'
    | 'contains'
    | 'exists'
    | 'gte'
    | 'lte'
    | 'gt'
    | 'lt'
    | 'between'
    | 'length'
    | 'matches'
    | 'matchesShape'
    | 'matchesShapeComplete'
    | 'sameUniqueStringSet';

export type RallarBlackBoxTestAssertCommand =
    & RallarBlackBoxTestCommandBase<'assert'>
    & (
        | Readonly<{
            source: string;
            operator: Exclude<RallarBlackBoxTestAssertOperator, 'sameUniqueStringSet'>;
            expected?: ApiJsonValue;
            comparisonSource?: never;
        }>
        | Readonly<{
            source: string;
            operator: RallarBlackBoxTestAssertComparisonOperator;
            comparisonSource: string;
            expected?: never;
        }>
    );

export interface RallarBlackBoxTestRtcConnectReadiness {
    readonly minReadyPeers?: number;
    readonly timeoutMs?: number;
    readonly intervalMs?: number;
}

export type RallarBlackBoxTestRtcConnectCommand =
    & RallarBlackBoxTestCommandBase<'rtc.connect'>
    & Readonly<{
        connection?: string;
        actor?: string;
        roomId?: string;
        applicationId?: string;
        workspaceId?: string;
        scope?: RallarBlackBoxTestRecord;
        roomRef?: RallarBlackBoxTestRecord;
        minSnapshotVersion?: number;
        // Only a connect names messages.ws: it subscribes the typed inbound channel with no RTC lane.
        transport?: Extract<RallarBlackBoxTestTransport, 'realtime' | 'messages.rtc' | 'messages.ws'>;
        rallar?: RallarBlackBoxTestRecord;
        readiness?: RallarBlackBoxTestRtcConnectReadiness;
    }>;

export type RallarBlackBoxTestRtcSendCommand =
    & RallarBlackBoxTestCommandBase<'rtc.send'>
    & Readonly<{
        connection?: string;
        send?: unknown;
        expect?: unknown; // black-box-runner-adapter in-process only; control validators reject it
        applicationId?: string;
        workspaceId?: string;
        scope?: RallarBlackBoxTestRecord;
        roomRef?: RallarBlackBoxTestRecord;
        minSnapshotVersion?: number;
        transport?: Extract<RallarBlackBoxTestTransport, 'realtime' | 'messages.rtc'>;
        observe?: 'rejected';
    }>;

export type RallarBlackBoxTestMessagesCarrier = 'ws' | 'rtc' | 'rtc-with-ws-fallback';

export type RallarBlackBoxTestMessagesSendCommand =
    & RallarBlackBoxTestCommandBase<'messages.send'>
    & Readonly<{
        connection?: string;
        carrier: RallarBlackBoxTestMessagesCarrier;
        typeId: string;
        topicId?: string;
        payload: RallarBlackBoxTestJsonValue;
        /** The channel the page opens for the send; absent, a send to a `toPeer` is a `command`, any other a `notification`. */
        purpose?: ALChannelPurpose;
        /** The live channel's pacing: required with purpose `live` and refused with any other. */
        publication?: ALPublicationPolicy;
        roomRef?: RallarBlackBoxTestRecord;
        scope?: 'room' | 'world' | 'principal';
        /** With scope `principal`: the principal whose live sessions in the room the send addresses. */
        principalId?: string;
        /** A fixed audience by lane role, each resolved by the page as `BlackBoxRallarRecipientPeer` states. */
        recipientPeers?: readonly BlackBoxRallarRecipientPeer[];
        /** The room's sessions the send skips, by lane role, each resolved as `recipientPeers` resolves it. */
        exceptPeers?: readonly BlackBoxRallarRecipientPeer[];
        /** A fixed audience by principal: the page names those principals' live sessions, its own left out. */
        recipientPrincipalIds?: readonly string[];
        /** `exclusive` claims the send's resource for the sending session; absent, the send is `shared`. */
        ownership?: ALOwnershipAlgo;
        /** The route's resource, which an exclusive send claims; absent, the product mints a fresh one per send. */
        resourceId?: string;
        reliability?: ALReliability;
        ack?: 'none' | 'receiver' | 'all-logical-recipients' | 'group-leader';
        durability?: ALDurabilityAlgo;
        /** What the typed channel does when its durable storage is unavailable; absent, it refuses. */
        onStorageUnavailable?: 'refuse' | 'volatile';
        ttlMs?: number;
        orderingKey?: string;
        seq?: number;
        handleId?: string;
        /**
         * One peer by its lane role: `receiver` is the one other live session of the room, or in a room of several
         * the session `recipientPeers` names `receiver`, resolved by the page at send time. Absent, the send addresses
         * its scope.
         */
        toPeer?: 'server' | 'receiver';
        /** A harness floor, resolved to an absolute one at send time; absent, the product stamps the sender's version. */
        minSnapshotVersion?: Readonly<{ absolute: number; }> | Readonly<{ aboveCurrentBy: number; }>;
        qos?: Readonly<{ ack: Readonly<{ algo: ALAckAlgo; }>; }>;
        /** The retransmits each receiver's gap requests may draw, at least 1; absent, the product's repair budget. */
        maxRepairs?: number;
        /** A latest-wins send that replaces the earlier open sends of this key. */
        supersedenceKey?: string;
        /** As `rtc.send`'s: only the product's validation refusal of the call is the value; a handle fails the step. */
        observe?: 'call-refused';
    }>;

/**
 * A harness capability, not a product path: re-admits the envelope an earlier handle's first carrier captured on
 * the other carrier, and names nothing else a send would.
 */
export type RallarBlackBoxTestMessagesReplayCommand =
    & RallarBlackBoxTestCommandBase<'messages.send'>
    & Readonly<{
        connection?: string;
        replayOnCarrier: Readonly<{ handleId: string; carrier: ALDeliveryCarrier; }>;
    }>;

export type RallarBlackBoxTestMessagesObserveCommand =
    & RallarBlackBoxTestCommandBase<'messages.observe'>
    & Readonly<{
        connection?: string;
        handleId: string;
        state: readonly ALDeliveryState[];
    }>;

export type RallarBlackBoxTestMessagesCancelCommand =
    & RallarBlackBoxTestCommandBase<'messages.cancel'>
    & Readonly<{ connection?: string; handleId: string; }>;

export type RallarBlackBoxTestMessagesReceivedCommand =
    & RallarBlackBoxTestCommandBase<'messages.received'>
    & Readonly<{
        connection?: string;
        typeId: string;
        msgId?: string;
        count: number;
        absent?: boolean;
        /** A payload field that must ascend strictly in arrival order; an absence claim takes none. */
        ascendingBy?: string;
        /**
         * Without it, only `windowMs` ends a presence count short. With it, the count also fails once this long passes with
         * no new copy since the count started or since its latest copy; an absence claim takes none.
         */
        stallMs?: number;
        /**
         * Without it, the count reads no age and its result names no `sampleAge`. With it, a payload field holding the
         * epoch in milliseconds at which each copy was sent, from which the result reads the copies' ages; an absence
         * claim takes none.
         */
        ageFrom?: string;
        /**
         * Without it, an age is this agent's clock less the stamp as it stands. With it, beside `ageFrom`, the id of an
         * earlier `clock.offset`: the stamps are on the API's clock, and each arrival is put on it before the age is taken.
         */
        clockFrom?: string;
        windowMs: number;
    }>;

export type RallarBlackBoxTestMessagesReceiptsCommand =
    & RallarBlackBoxTestCommandBase<'messages.receipts'>
    & Readonly<{ connection?: string; handleId: string; }>;

/** Waits for one reply to an earlier send's handle; a timeout is the command's value, never its failure. */
export type RallarBlackBoxTestMessagesAwaitReplyCommand =
    & RallarBlackBoxTestCommandBase<'messages.awaitReply'>
    & Readonly<{ connection?: string; handleId: string; timeoutMs: number; }>;

export type RallarBlackBoxTestMessagesReplyCommand =
    & RallarBlackBoxTestCommandBase<'messages.reply'>
    & Readonly<{
        connection?: string;
        /** The type of the received request; with `index`, the 1-based arrival among that type's last 16. */
        typeId: string;
        index: number;
        payload: RallarBlackBoxTestJsonValue;
        /** The reply's own handle, for `messages.observe`. */
        handleId: string;
    }>;

/** Elects the page's session to receive its connection's granted topic; the token is kept by `subscriptionId`. */
export type RallarBlackBoxTestMessagesSubscribeCommand =
    & RallarBlackBoxTestCommandBase<'messages.subscribe'>
    & Readonly<{ connection?: string; subscriptionId: string; }>;

export type RallarBlackBoxTestMessagesUnsubscribeCommand =
    & RallarBlackBoxTestCommandBase<'messages.unsubscribe'>
    & Readonly<{ connection?: string; subscriptionId: string; }>;

export type RallarBlackBoxTestMessagesSubscriptionsCommand =
    & RallarBlackBoxTestCommandBase<'messages.subscriptions'>
    & Readonly<{ connection?: string; }>;

export type RallarBlackBoxTestMessagesControlCommand =
    & RallarBlackBoxTestCommandBase<'messages.control'>
    & RallarBlackBoxTestMessagesControlFields;

export type RallarBlackBoxTestFaultInjectCommand =
    | RallarBlackBoxTestTransportFaultInjectCommand
    | RallarBlackBoxTestStorageFaultInjectCommand
    | RallarBlackBoxTestProductSocketFaultInjectCommand;

export type RallarBlackBoxTestTransportFaultInjectCommand =
    & RallarBlackBoxTestCommandBase<'fault.inject'>
    & Readonly<{
        faultId: string;
        carrier: 'ws' | 'rtc';
        match: Readonly<{ controlType?: 'ack' | 'nack' | 'repair'; typeId?: string; msgId?: string; }>;
        /** `backpressure` holds the carrier at its high watermark per matching origination; `rewrite` is `rtc`'s alone. */
        action:
            | Exclude<ScriptedTransportFault['action'], Readonly<{ rewrite: TransportFaultRewrite; }>>
            | Readonly<{ rewrite: AlmFaultRewrite; }>;
        remaining: ScriptedTransportFault['remaining'];
    }>;

/** An absent `match.kind` faults every operation of the owner; `quota` still fails only its writes. */
export type RallarBlackBoxTestStorageFaultInjectCommand =
    & RallarBlackBoxTestCommandBase<'fault.inject'>
    & Readonly<{
        faultId: string;
        carrier: 'storage';
        match: Readonly<{ owner: IndexedDbOperationOwner; kind?: IndexedDbOperationKind; }>;
        action: ScriptedStorageFault['action'];
        remaining: ScriptedStorageFault['remaining'];
    }>;

/**
 * `close` drops the page's product socket with reconnect disabled; `reopen` opens a new authorised one.
 * `withholdReceived` keeps each frame the socket receives whose JSON text contains the text from the page, every
 * later copy included, until `receive-all`.
 */
export type RallarBlackBoxTestProductSocketFaultInjectCommand =
    & RallarBlackBoxTestCommandBase<'fault.inject'>
    & Readonly<{ faultId: string; carrier: 'product-socket'; action: BlackBoxProductSocketAction; }>;

export type BlackBoxProductSocketAction =
    | 'close'
    | 'reopen'
    | 'receive-all'
    | Readonly<{ withholdReceived: string; }>;

export type RallarBlackBoxTestStorageCountersCommand =
    & RallarBlackBoxTestCommandBase<'storage.counters'>
    & Readonly<{ reset?: boolean; }>;

export type RallarBlackBoxTestAgentReloadCommand =
    & RallarBlackBoxTestCommandBase<'agent.reload'>
    & Readonly<{ readyTimeoutMs: number; }>;

export interface RallarBlackBoxTestRtcStreamThresholds {
    readonly minSendSuccessRatio?: number;
    readonly maxDroppedFrames?: number;
    readonly maxBackpressureCount?: number;
    readonly maxP95SendDurationMs?: number;
    readonly maxP99SendDurationMs?: number;
    readonly maxAverageStartDriftMs?: number;
    readonly maxStartDriftMs?: number;
    readonly maxJitterMs?: number;
}

export type RallarBlackBoxTestRtcStreamCommand =
    & RallarBlackBoxTestCommandBase<'rtc.stream'>
    & Readonly<{
        connection?: string;
        actor?: string;
        roomId?: string;
        applicationId?: string;
        workspaceId?: string;
        scope?: RallarBlackBoxTestRecord;
        roomRef?: RallarBlackBoxTestRecord;
        minSnapshotVersion?: number;
        transport?: Extract<RallarBlackBoxTestTransport, 'realtime' | 'messages.rtc'>;
        send: unknown;
        count?: number;
        durationMs?: number;
        intervalMs?: number;
        rateHz?: number;
        maxInFlight?: number;
        drainTimeoutMs?: number;
        continueOnSendFailure?: boolean;
        progressEveryMs?: number;
        sampleEvery?: number;
        thresholds?: RallarBlackBoxTestRtcStreamThresholds;
    }>;

export type RallarBlackBoxTestWsOpenCommand =
    & RallarBlackBoxTestCommandBase<'ws.open'>
    & Readonly<{
        connection?: string;
        url?: string;
        protocols?: string | readonly string[];
        headers?: Readonly<Record<string, string>>;
    }>;

export type RallarBlackBoxTestWsSendCommand =
    & RallarBlackBoxTestCommandBase<'ws.send'>
    & Readonly<{
        connection?: string;
        data: unknown;
    }>;

export type RallarBlackBoxTestWsCloseCommand =
    & RallarBlackBoxTestCommandBase<'ws.close'>
    & Readonly<{
        connection?: string;
        code?: number;
        reason?: string;
    }>;

/** Measures the agent's clock against the API's (`GET /api/time`); `timeoutMs` bounds the whole measurement. */
export type RallarBlackBoxTestClockOffsetCommand = RallarBlackBoxTestCommandBase<'clock.offset'>;

export type RallarBlackBoxTestHttpRequestCommand =
    & RallarBlackBoxTestCommandBase<'http.request'>
    & Readonly<{
        request: Readonly<{
            url?: string;
            path?: string;
            method?: string;
            headers?: Readonly<Record<string, string>>;
            body?: unknown;
            credentials?: RequestCredentials;
            mode?: RequestMode;
        }>;
        response?: Readonly<{
            body?: 'none' | 'text' | 'json';
            maxBodyChars?: number;
            acceptedStatusCodes?: readonly number[];
        }>;
    }>;

export type RallarBlackBoxTestCrdtOpenCommand =
    & RallarBlackBoxTestCommandBase<'crdt.open'>
    & Readonly<{
        rallar?: BlackBoxRallarCrdtConnectionInput;
        handle?: string;
        name: string;
        applicationId?: string;
        workspaceId?: string;
        documentId?: string;
        documentType?: string;
        scope?: RallarBlackBoxTestRecord;
        roomRef?: RallarBlackBoxTestRecord;
        principalId?: string;
        customScope?: string;
        transport?: RallarBlackBoxTestCrdtTransport;
        persist?: boolean;
        tabSync?: boolean;
        initialValue?: unknown;
        policies?: readonly RallarBlackBoxTestRecord[];
        validation?: RallarBlackBoxTestRecord;
        encryption?: RallarBlackBoxTestRecord;
        durableCatchUp?: false | 'http';
    }>;

export type RallarBlackBoxTestCrdtApplyCommand =
    & RallarBlackBoxTestCommandBase<'crdt.apply'>
    & Readonly<{
        handle: string;
        batch: RallarBlackBoxTestRecord;
    }>;

export type RallarBlackBoxTestCrdtReadCommand =
    & RallarBlackBoxTestCommandBase<'crdt.read'>
    & Readonly<{
        handle: string;
    }>;

export type RallarBlackBoxTestCrdtSyncCommand =
    & RallarBlackBoxTestCommandBase<'crdt.sync'>
    & Readonly<{
        handle: string;
        reason?: string;
        transport?: RallarBlackBoxTestCrdtTransport;
    }>;

export type RallarBlackBoxTestCrdtHealthCommand =
    & RallarBlackBoxTestCommandBase<'crdt.health'>
    & Readonly<{
        handle: string;
    }>;

export type RallarBlackBoxTestCrdtWaitConditionSource = 'value' | 'health';

export type RallarBlackBoxTestCrdtWaitOperator =
    | 'equals'
    | 'notEquals'
    | 'contains'
    | 'exists'
    | 'gte'
    | 'lte';

export interface RallarBlackBoxTestCrdtWaitCondition {
    readonly source: RallarBlackBoxTestCrdtWaitConditionSource;
    readonly path?: string;
    readonly operator: RallarBlackBoxTestCrdtWaitOperator;
    readonly expected?: unknown;
    readonly comparisonSource?: never;
    readonly comparisonExists?: never;
}

export type RallarBlackBoxTestCrdtWaitCommand =
    & RallarBlackBoxTestCommandBase<'crdt.wait'>
    & Readonly<{
        handle: string;
        intervalMs?: number;
        stableForMs?: number;
        sync?:
            | false
            | Readonly<{
                reason?: string;
                transport?: RallarBlackBoxTestCrdtTransport;
            }>;
        conditions: readonly RallarBlackBoxTestCrdtWaitCondition[];
    }>;

export type RallarBlackBoxTestCrdtUndoRedoCommand =
    & RallarBlackBoxTestCommandBase<'crdt.undo' | 'crdt.redo'>
    & Readonly<{
        handle: string;
        targetOperationGroupId: string;
        operations: readonly RallarBlackBoxTestRecord[];
        operationGroupId?: string;
    }>;

export type RallarBlackBoxTestCrdtCloseDestroyCommand =
    & RallarBlackBoxTestCommandBase<'crdt.close' | 'crdt.destroy'>
    & Readonly<{
        handle: string;
    }>;

export type RallarBlackBoxTestCrdtCommand =
    | RallarBlackBoxTestCrdtOpenCommand
    | RallarBlackBoxTestCrdtApplyCommand
    | RallarBlackBoxTestCrdtReadCommand
    | RallarBlackBoxTestCrdtSyncCommand
    | RallarBlackBoxTestCrdtHealthCommand
    | RallarBlackBoxTestCrdtWaitCommand
    | RallarBlackBoxTestCrdtUndoRedoCommand
    | RallarBlackBoxTestCrdtCloseDestroyCommand;

export interface RallarBlackBoxTestRoomFields {
    readonly roomId?: string;
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly scope?: RallarBlackBoxTestRecord;
    readonly roomRef?: RallarBlackBoxTestRecord;
}

export type RallarBlackBoxTestDirectorAppointCommand =
    & RallarBlackBoxTestCommandBase<'director.appoint'>
    & RallarBlackBoxTestRoomFields
    & Readonly<{
        heartbeatTtlMs?: number;
    }>;

export type RallarBlackBoxTestDirectorResignCommand =
    & RallarBlackBoxTestCommandBase<'director.resign'>
    & RallarBlackBoxTestRoomFields;

export type RallarBlackBoxTestDirectorStatusCommand =
    & RallarBlackBoxTestCommandBase<'director.status'>
    & RallarBlackBoxTestRoomFields
    & Readonly<{
        /** `true` re-reads the room over REST first; `when-absent` only while the page holds no snapshot of the room. */
        refresh?: boolean | 'when-absent';
        now?: number;
    }>;

export type RallarBlackBoxTestDirectorRelayStartCommand =
    & RallarBlackBoxTestCommandBase<'director.relay.start'>
    & RallarBlackBoxTestRoomFields
    & Readonly<{
        handle: string;
        topicId?: string;
        intentTypeId: string;
        outputTypeId: string;
        heartbeatTypeId?: string;
        snapshotTypeId?: string;
        syncRequestTypeId?: string;
        heartbeatIntervalMs?: number;
        snapshotIntervalMs?: number;
        snapshot?: unknown;
    }>;

export type RallarBlackBoxTestDirectorIntentCommand =
    & RallarBlackBoxTestCommandBase<'director.intent'>
    & Readonly<{
        handle: string;
        intent: unknown;
    }>;

export type RallarBlackBoxTestDirectorSyncRequestCommand =
    & RallarBlackBoxTestCommandBase<'director.sync.request'>
    & Readonly<{
        handle: string;
        payload?: unknown;
    }>;

export type RallarBlackBoxTestDirectorRelayStopCommand =
    & RallarBlackBoxTestCommandBase<'director.relay.stop'>
    & Readonly<{
        handle: string;
    }>;

export type RallarBlackBoxTestDirectorCommand =
    | RallarBlackBoxTestDirectorAppointCommand
    | RallarBlackBoxTestDirectorResignCommand
    | RallarBlackBoxTestDirectorStatusCommand
    | RallarBlackBoxTestDirectorRelayStartCommand
    | RallarBlackBoxTestDirectorIntentCommand
    | RallarBlackBoxTestDirectorSyncRequestCommand
    | RallarBlackBoxTestDirectorRelayStopCommand;

export type RallarBlackBoxTestFormationCommandCommand =
    & RallarBlackBoxTestCommandBase<'formation.command'>
    & RallarBlackBoxTestRoomFields
    & Readonly<{
        command: string;
        layout?: RallarBlackBoxTestRecord;
        landing?: string;
        reason?: string;
    }>;

export type RallarBlackBoxTestFormationReadinessCommand =
    & RallarBlackBoxTestCommandBase<'formation.readiness'>
    & RallarBlackBoxTestRoomFields;

export type RallarBlackBoxTestFormationCommand =
    | RallarBlackBoxTestFormationCommandCommand
    | RallarBlackBoxTestFormationReadinessCommand;

export type RallarBlackBoxTestHealthCommand =
    & RallarBlackBoxTestCommandBase<'health'>
    & Readonly<{
        includeRtcDiagnostics?: boolean;
    }>;

export type RallarBlackBoxTestCloseCommand =
    & RallarBlackBoxTestCommandBase<'close'>
    & Readonly<{
        /** Close retained resources only if this successful exclusive top-level invocation is still the idle owner. */
        targetCommandId?: string;
    }>;

export type RallarBlackBoxTestSimpleCommand =
    | RallarBlackBoxTestHealthCommand
    | RallarBlackBoxTestCommandBase<'rooms.leave'>
    | RallarBlackBoxTestCommandBase<'stats'>
    | RallarBlackBoxTestCloseCommand
    | RallarBlackBoxTestCommandBase<'reset'>;

export type RallarBlackBoxTestCommand =
    | RallarBlackBoxTestConfigureCommand
    | RallarBlackBoxTestRecipeLoadCommand
    | RallarBlackBoxTestRecipeRunCommand
    | RallarBlackBoxTestRecipeCancelCommand
    | RallarBlackBoxTestLoopCommand
    | RallarBlackBoxTestParallelCommand
    | RallarBlackBoxTestWaitCommand
    | RallarBlackBoxTestBarrierCommand
    | RallarBlackBoxTestAssertCommand
    | RallarBlackBoxTestRtcConnectCommand
    | RallarBlackBoxTestRtcSendCommand
    | RallarBlackBoxTestRtcStreamCommand
    | RallarBlackBoxTestMessagesSendCommand
    | RallarBlackBoxTestMessagesReplayCommand
    | RallarBlackBoxTestMessagesObserveCommand
    | RallarBlackBoxTestMessagesCancelCommand
    | RallarBlackBoxTestMessagesReceivedCommand
    | RallarBlackBoxTestMessagesReceiptsCommand
    | RallarBlackBoxTestMessagesControlCommand
    | RallarBlackBoxTestMessagesAwaitReplyCommand
    | RallarBlackBoxTestMessagesReplyCommand
    | RallarBlackBoxTestMessagesSubscribeCommand
    | RallarBlackBoxTestMessagesUnsubscribeCommand
    | RallarBlackBoxTestMessagesSubscriptionsCommand
    | RallarBlackBoxTestFaultInjectCommand
    | RallarBlackBoxTestStorageCountersCommand
    | RallarBlackBoxTestAgentReloadCommand
    | RallarBlackBoxTestWsOpenCommand
    | RallarBlackBoxTestWsSendCommand
    | RallarBlackBoxTestWsCloseCommand
    | RallarBlackBoxTestHttpRequestCommand
    | RallarBlackBoxTestClockOffsetCommand
    | RallarBlackBoxTestCrdtCommand
    | RallarBlackBoxTestDirectorCommand
    | RallarBlackBoxTestFormationCommand
    | RallarBlackBoxTestSimpleCommand;

export const RALLAR_BLACK_BOX_TEST_RESULT_STATUSES = ['ok', 'failed', 'cancelled', 'skipped'] as const;

export type RallarBlackBoxTestResultStatus = typeof RALLAR_BLACK_BOX_TEST_RESULT_STATUSES[number];

export interface RallarBlackBoxTestError {
    readonly code: string;
    readonly message: string;
    readonly details?: unknown;
}

export interface RallarBlackBoxTestResult<T = unknown> {
    /** Absent on externally supplied results that cannot authorize payload release. */
    readonly capture?: ResultCaptureIdentity;
    readonly commandId: string;
    readonly kind: RallarBlackBoxTestCommandKind;
    readonly status: RallarBlackBoxTestResultStatus;
    readonly ok: boolean;
    readonly startedAtEpochMs: number;
    readonly endedAtEpochMs: number;
    readonly durationMs: number;
    readonly value?: T;
    readonly error?: RallarBlackBoxTestError;
    readonly replayed?: boolean;
}

/** Paths are recorded relative to the composite root; readers rebase them under the parent path. */
export interface RallarBlackBoxTestCompositeChildResult {
    readonly commandId: string;
    /** Absent when the recipe template names no command id. */
    readonly originalCommandId?: string;
    readonly parentCommandId: string;
    readonly path: string;
    readonly sourceRecipePath: string;
    readonly childIndex: number;
    readonly commandIndex: number;
    readonly result: RallarBlackBoxTestResult;
}

export interface RallarBlackBoxTestParallelChildResult extends RallarBlackBoxTestCompositeChildResult {
    readonly groupId: string;
    readonly groupIndex: number;
}

export interface RallarBlackBoxTestSendObservation {
    readonly commandId: string;
    readonly kind: Extract<RallarBlackBoxTestCommandKind, 'rtc.send' | 'ws.send'>;
    readonly transport?: RallarBlackBoxTestTransport;
    readonly durationMs: number;
    readonly ok: boolean;
    readonly status?: string;
    readonly queued?: boolean;
    readonly enqueued?: boolean;
    readonly backpressured?: boolean;
    readonly droppedPayloadCount?: number;
    readonly replacedPayloadCount?: number;
    readonly errorCode?: string;
}

/** Every scheduled frame records its timing; a dropped frame starts and completes at the moment it was dropped. */
export interface RallarBlackBoxTestRtcStreamFrameObservation {
    readonly index: number;
    readonly iteration: number;
    readonly commandId: string;
    readonly scheduledAtEpochMs: number;
    readonly startedAtEpochMs: number;
    readonly completedAtEpochMs: number;
    readonly startDriftMs: number;
    readonly durationMs: number;
    readonly ok: boolean;
    /** Present only when the in-flight limit dropped the frame before it was sent. */
    readonly dropped?: true;
    /** Present only when a typed-message send result was decoded for the frame. */
    readonly queued?: boolean;
    /** Present only when a typed-message send result was decoded for the frame. */
    readonly enqueued?: boolean;
    /** Absent when no send result was decoded for the frame. */
    readonly backpressured?: boolean;
    /** Absent when the send result did not decode. */
    readonly status?: string;
    /** Absent when the frame completed without an error. */
    readonly errorCode?: string;
}

export interface RallarBlackBoxTestRtcStreamThresholdFailure {
    readonly name: keyof RallarBlackBoxTestRtcStreamThresholds;
    readonly category: 'pacing' | 'delivery' | 'backpressure';
    readonly threshold: number | boolean;
    readonly actual: number | boolean;
    readonly message: string;
}

export interface RallarBlackBoxTestRtcStreamResultValue {
    readonly commandId: string;
    /** Absent when the stream command names no transport. */
    readonly transport?: Extract<RallarBlackBoxTestTransport, 'realtime' | 'messages.rtc'>;
    readonly plannedFrames: number;
    readonly scheduledFrames: number;
    readonly attemptedFrames: number;
    readonly completedFrames: number;
    readonly failedFrames: number;
    readonly droppedFrames: number;
    readonly backpressureCount: number;
    readonly startedAtEpochMs: number;
    readonly endedAtEpochMs: number;
    readonly elapsedMs: number;
    /** Absent when the command sets no rate and no positive interval. */
    readonly requestedRateHz?: number;
    /** Absent when no time elapsed. */
    readonly achievedScheduleHz?: number;
    /** Absent when no time elapsed. */
    readonly achievedCompletionHz?: number;
    /** Each drift and jitter statistic is absent when too few frames were scheduled to compute it. */
    readonly pacing: Readonly<{
        intervalMs: number;
        maxStartDriftMs?: number;
        averageStartDriftMs?: number;
        maxJitterMs?: number;
        lateFrameCount: number;
    }>;
    /** Each statistic is absent when no frame was attempted. */
    readonly duration: Readonly<{
        minMs?: number;
        p50Ms?: number;
        p95Ms?: number;
        p99Ms?: number;
        maxMs?: number;
        averageMs?: number;
    }>;
    readonly thresholdFailures: readonly RallarBlackBoxTestRtcStreamThresholdFailure[];
    readonly observations: readonly RallarBlackBoxTestRtcStreamFrameObservation[];
}

export interface RallarBlackBoxTestParallelGroupResult {
    readonly groupId: string;
    readonly commandCount: number;
    readonly passed: number;
    readonly failed: number;
    readonly cancelled: boolean;
    readonly durationMs: number;
    readonly results: readonly RallarBlackBoxTestParallelChildResult[];
}

export interface RallarBlackBoxTestParallelResultValue {
    readonly commandId: string;
    readonly groupCount: number;
    readonly maxConcurrency: number;
    readonly passed: number;
    readonly failed: number;
    readonly cancelled: boolean;
    readonly groups: readonly RallarBlackBoxTestParallelGroupResult[];
}

export interface RallarBlackBoxTestWaitResultValue {
    readonly matched: boolean;
    /** The matching events a counting wait found when its window closed. */
    readonly count?: number;
    readonly absent?: true;
    readonly timedOut?: boolean;
    readonly cancelled?: boolean;
    readonly event?: RallarBlackBoxTestEvent;
}

export type {
    RallarBlackBoxTestAssertResultValue,
    RallarBlackBoxTestComparisonAssertResultValue,
    RallarBlackBoxTestValueAssertResultValue
} from './assert/assert-result-contracts.ts';

export type RallarBlackBoxTestEventKind =
    | 'event'
    | 'diagnostic'
    | 'message'
    | 'stats'
    | 'report'
    | 'result'
    | 'state';

export namespace RallarBlackBoxTestEvent {
    /** Captured execution provenance; callers cannot assign ownership through recordEvent or command metadata. */
    export interface ControlExecution extends ControlClientIdentity {
        readonly rootCommandId: string;
    }
}

export type RallarBlackBoxTestEvent<T = unknown> = Readonly<{
    eventId: string;
    /** Present on runtime events; absent on independently produced controller statistics and reports. */
    history?: RallarBlackBoxEventHistorySequence;
    kind: RallarBlackBoxTestEventKind;
    topic: string;
    atEpochMs: number;
    commandId?: string;
    connection?: string;
    actor?: string;
    transport?: RallarBlackBoxTestTransport;
    severity?: RallarBlackBoxTestSeverity;
    payload?: T;
    /** Absent for local events; owned descendants retain the admitted control root and address. */
    control?: RallarBlackBoxTestEvent.ControlExecution;
}>;

export type RallarBlackBoxTestRuntimeEventInput = Omit<RallarBlackBoxTestEvent, 'eventId' | 'atEpochMs' | 'history'>;

export interface RallarBlackBoxTestReportFragment {
    readonly reportId: string;
    readonly runId?: string;
    readonly agentId?: string;
    readonly atEpochMs: number;
    readonly summary?: unknown;
    readonly results?: readonly RallarBlackBoxTestResult[];
    readonly events?: readonly RallarBlackBoxTestEvent[];
    readonly stats?: RallarBlackBoxTestStatsSnapshot;
}

export interface RallarBlackBoxTestState {
    readonly resultHistory: RuntimeResultHistory;
    readonly eventHistory: RallarBlackBoxEventHistory;
    readonly connection: RallarBlackBoxTestConnectionFacts;
    readonly status: RallarBlackBoxTestRuntimeStatus;
    readonly currentConfig?: RallarBlackBoxTestConfig;
    readonly loadedRecipe?: RallarBlackBoxTestRecipe;
    readonly activeCommand?: RallarBlackBoxTestCommand & Readonly<{ commandId: string; }>;
    readonly activeCommandStartedAtEpochMs?: number;
    readonly commandHistory: readonly RallarBlackBoxTestResult[];
    readonly events: readonly RallarBlackBoxTestEvent[];
    readonly latestStats?: RallarBlackBoxTestStatsSnapshot;
    readonly failures: readonly RallarBlackBoxTestResult[];
    readonly resultCache: Readonly<Record<string, RallarBlackBoxTestResult>>;
}

export type RallarBlackBoxTestStateListener = (
    state: RallarBlackBoxTestState
) => void | Promise<void>;

export interface RallarBlackBoxTestCommandOutcome {
    readonly status: RallarBlackBoxTestResultStatus;
    readonly value?: unknown;
    readonly error?: RallarBlackBoxTestError;
    readonly nextStatus?: RallarBlackBoxTestRuntimeStatus;
}

export interface RallarBlackBoxTestCommandContext {
    /** True for a command, or a recipe, the control server sent; it uses the page's own addresses only. */
    readonly fromControlServer: boolean;
    readonly waitForLayout?: WaitForLayout;
    /** Absent for a command runner invoked outside an owned runtime sequence. */
    readonly rtcCapture?: RecipeCaptureSequence.Selection;
    state(): RallarBlackBoxTestState;
    config(): RallarBlackBoxTestConfig | undefined;
    abortSignal?(): AbortSignal | undefined;
    recordEvent(event: RallarBlackBoxTestRuntimeEventInput): void;
    updateStats(commandId?: string): Promise<RallarBlackBoxTestStatsSnapshot>;
}

export type RallarBlackBoxTestCommandRunner = (
    command: RallarBlackBoxTestCommand & Readonly<{ commandId: string; }>,
    context: RallarBlackBoxTestCommandContext
) =>
    | RallarBlackBoxTestCommandOutcome
    | undefined
    | Promise<RallarBlackBoxTestCommandOutcome | undefined>;

export type RallarBlackBoxTestCleanupReason =
    | 'cancelled'
    | 'failed'
    | 'timed-out';

export interface RallarBlackBoxTestCleanupInput {
    readonly reason: RallarBlackBoxTestCleanupReason;
    readonly commandId?: string;
    readonly recipeId?: string;
    readonly status?: RallarBlackBoxTestResultStatus;
    readonly error?: RallarBlackBoxTestError;
}

export type RallarBlackBoxTestRuntimeCleanup = (
    input: RallarBlackBoxTestCleanupInput,
    context: RallarBlackBoxTestCommandContext
) => void | Promise<void>;

/** Installed runner support, declared by its construction owner; this never certifies an applied SDK receipt. */
export interface RallarBlackBoxRtcCaptureSupport {
    readonly configurationVersion: 1;
    readonly modes: readonly RtcSignalingDiagnostics.CaptureMode[];
}

/** Optional third-argument facts for one owned recipe admission; snapshotted before registration and effects. */
export interface RallarBlackBoxTestRunInput {
    readonly eventHistorySelection?: RecipeEventHistorySelection;
    readonly recipeExecution?: ControlCommandEnvelope['recipeExecution'];
}

export interface RallarBlackBoxTestRuntime {
    /** Absent for simulated, missing or unverified command runners. Immutable for this runtime's lifetime. */
    readonly rtcCaptureSupport?: RallarBlackBoxRtcCaptureSupport;
    /** The optional second argument scopes result caching; the third carries owned recipe facts. Both are snapshotted before callbacks. */
    run(
        command: RallarBlackBoxTestCommand,
        controlIdentity?: ControlClientIdentity,
        input?: RallarBlackBoxTestRunInput
    ): Promise<RallarBlackBoxTestResult>;
    /** Releases only this assignment's settled outer execution, including a terminal page replacement. */
    releaseResults(request: ResultReleaseRequest): Promise<ResultReleaseOutcome>;
    releaseRecipeExecution(rootCommandId: string, controlIdentity?: ControlClientIdentity): void;
    state(): RallarBlackBoxTestState;
    /**
     * The runtime's stats, recorded nowhere, with the page's own readings while a recipe runs. Outside a recipe it reads
     * no page. A reading that fails or does not settle in time is left out and named.
     */
    readRecipeStats(): Promise<RallarBlackBoxRecipeStats>;
    beginEventCapture(identity: ControlClientIdentity): void;
    recordEventCaptureGap(reason: string): void;
    recordEvent(event: RallarBlackBoxTestRuntimeEventInput): void;
    subscribe(listener: RallarBlackBoxTestStateListener): () => void;
}
export type {
    RallarBlackBoxCommandCapability,
    RallarBlackBoxCommandProviderMode,
    RallarBlackBoxCommandRuntimeSurface
} from './schema/rallar-black-box-command-capabilities.ts';
