import { BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/messaging/black-box-rallar-delivery-error-message-prefixes.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { decodeTransportFaultActedCounts } from '@shared/transport-faults/to-transport-fault-acted-counts.ts';
import type { BrowserCommandAbortScope } from '../browser/browser-command-cancellation.ts';
import type { RallarBlackBoxBrowserRallarRuntime } from '../browser/browser-command-contracts.ts';
import type { RallarBlackBoxClockReading } from '../clock/compute-rallar-black-box-clock-offset.ts';
import { resolveClockFromReference } from '../clock/resolve-clock-from-reference.ts';
import { toRallarBlackBoxRuntimeDiagnostic, type RallarBlackBoxRuntimeDiagnosticEvidence } from '../diagnostics.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestCommandContext,
    RallarBlackBoxTestCommandOutcome,
    RallarBlackBoxTestFaultInjectCommand,
    RallarBlackBoxTestRecord,
    RallarBlackBoxTestSeverity
} from '../rallar-black-box-test-contracts.ts';
import { RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES } from '../schema/rallar-black-box-command-fields.ts';
import { computeWaitDeadlineEpochMs } from '../wait/wait-for-event.ts';
import { decodeAlmRuntimeRecord } from './decode-alm-runtime-record.ts';
import {
    ALM_INVALID_RUNTIME_RESULT_CODE,
    decodeAlmDeliveryResultValue,
    decodeAlmMessagesAwaitReplyResultValue,
    decodeAlmMessagesControlResultValue,
    decodeAlmMessagesReplayResultValue,
    decodeAlmMessagesReplyResultValue,
    decodeAlmMessagesSendResultValue,
    decodeAlmStorageCountersResultValue,
    requireAlmStringField,
    toAlmInvalidRuntimeResultError
} from './decode-alm-runtime-result.ts';
import {
    decodeAlmMessagesSubscriptionsResultValue,
    decodeAlmTopicSubscriptionResultValue
} from './decode-alm-topic-subscription-result.ts';
import { computeAlmReceivedSampleAge } from './messages-received/compute-alm-received-sample-age.ts';
import { decodeAlmReceivedMessageIdentity } from './messages-received/decode-alm-received-message-identity.ts';
import { observeAlmMatchingMessages } from './messages-received/observe-alm-matching-messages.ts';
import {
    computeAlmPayloadFieldAscends,
    toAlmReceivedOutcome,
    type AlmReceivedJudgement
} from './messages-received/to-alm-received-outcome.ts';
import type {
    RallarBlackBoxTestFaultInjectResultValue,
    RallarBlackBoxTestMessagesCallRefusalResultValue,
    RallarBlackBoxTestMessagesObserveResultValue,
    RallarBlackBoxTestMessagesReplayResultValue,
    RallarBlackBoxTestMessagesSendResultValue
} from './rallar-black-box-alm-result-values.ts';
import { resolveAlmControlReferences } from './resolve-alm-control-references.ts';
import { resolveAlmFaultMatchReferences } from './resolve-alm-fault-match-references.ts';
import type { RallarBlackBoxTestAlmCommandKind } from './validate-alm-control-command.ts';

export type RallarBlackBoxAlmCommandWithId =
    & Extract<RallarBlackBoxTestCommand, Readonly<{ kind: RallarBlackBoxTestAlmCommandKind; }>>
    & Readonly<{ commandId: string; }>;

/** Everything the ALM handlers borrow from the browser adapter, bound by the adapter itself. */
export interface RallarBlackBoxAlmBrowserPort {
    readonly requireRuntime: () => RallarBlackBoxBrowserRallarRuntime;
    readonly commandAbortScope: (
        command: RallarBlackBoxAlmCommandWithId,
        context: RallarBlackBoxTestCommandContext
    ) => BrowserCommandAbortScope;
    readonly withAbort: <T>(operation: Promise<T>, signal: AbortSignal | undefined) => Promise<T>;
    readonly resolveCommandFields: (
        command: RallarBlackBoxAlmCommandWithId,
        context: RallarBlackBoxTestCommandContext
    ) => RallarBlackBoxTestRecord;
    readonly resolveConnection: (
        command: RallarBlackBoxAlmCommandWithId,
        context: RallarBlackBoxTestCommandContext
    ) => string;
    readonly sleep: (ms: number) => Promise<void>;
    readonly now: () => number;
}

interface AlmBrowserCommandInput<K extends RallarBlackBoxTestAlmCommandKind> {
    readonly port: RallarBlackBoxAlmBrowserPort;
    readonly command: Extract<RallarBlackBoxAlmCommandWithId, Readonly<{ kind: K; }>>;
    readonly context: RallarBlackBoxTestCommandContext;
}

interface RunAlmRuntimeCommandInput<T extends RallarBlackBoxRuntimeDiagnosticEvidence> {
    readonly port: RallarBlackBoxAlmBrowserPort;
    readonly command: RallarBlackBoxAlmCommandWithId;
    readonly context: RallarBlackBoxTestCommandContext;
    readonly connection: string | undefined;
    readonly topic: string;
    readonly invoke: (runtime: RallarBlackBoxBrowserRallarRuntime) => Promise<T>;
}

interface RecordAlmDiagnosticInput<T extends RallarBlackBoxRuntimeDiagnosticEvidence> {
    readonly context: RallarBlackBoxTestCommandContext;
    readonly command: RallarBlackBoxAlmCommandWithId;
    readonly connection: string | undefined;
    readonly topic: string;
    readonly severity: RallarBlackBoxTestSeverity;
    readonly message: string | undefined;
    readonly value: T;
}

interface AlmFailureOutcomeInput {
    readonly context: RallarBlackBoxTestCommandContext;
    readonly command: RallarBlackBoxAlmCommandWithId;
    readonly connection: string | undefined;
    readonly topic: string;
    readonly error: Error;
}

type AlmDeliveryKind = 'messages.observe' | 'messages.cancel' | 'messages.receipts';

type AlmTopicSubscriptionKind = 'messages.subscribe' | 'messages.unsubscribe';

const ALM_DELIVERY_TOPICS: Readonly<Record<AlmDeliveryKind, string>> = {
    'messages.observe': 'rallar.bb.messages.observed',
    'messages.cancel': 'rallar.bb.messages.cancelled',
    'messages.receipts': 'rallar.bb.messages.receipts'
};

const ALM_TOPIC_SUBSCRIPTION_TOPICS: Readonly<Record<AlmTopicSubscriptionKind, string>> = {
    'messages.subscribe': 'rallar.bb.messages.subscribed',
    'messages.unsubscribe': 'rallar.bb.messages.unsubscribed'
};

const ALM_ERROR_CODES = {
    invalidCommandInput: 'RALLAR_BLACK_BOX_ALM_INVALID_COMMAND_INPUT',
    invalidRuntimeResult: ALM_INVALID_RUNTIME_RESULT_CODE,
    deliveryStateTimeout: 'RALLAR_BLACK_BOX_ALM_DELIVERY_STATE_TIMEOUT',
    scriptedPortsUnavailable: 'RALLAR_BLACK_BOX_ALM_SCRIPTED_PORTS_UNAVAILABLE',
    replayUnavailable: 'RALLAR_BLACK_BOX_ALM_REPLAY_UNAVAILABLE',
    rawControlUnavailable: 'RALLAR_BLACK_BOX_ALM_RAW_CONTROL_UNAVAILABLE',
    peerUnresolved: 'RALLAR_BLACK_BOX_ALM_PEER_UNRESOLVED',
    sendNotRefused: 'RALLAR_BLACK_BOX_ALM_SEND_NOT_REFUSED',
    replyRequestUnreceived: 'RALLAR_BLACK_BOX_ALM_REPLY_REQUEST_UNRECEIVED',
    commandAborted: 'RALLAR_BLACK_BOX_ALM_COMMAND_ABORTED'
} as const;

const ALM_PAGE_RUNTIME_ERROR_CODE_KEYS: readonly (keyof typeof BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES)[] = [
    'deliveryStateTimeout',
    'scriptedPortsUnavailable',
    'replayUnavailable',
    'rawControlUnavailable',
    'peerUnresolved',
    'sendNotRefused',
    'replyRequestUnreceived'
];

// The adapter's own abort fires a hair before the page's observe deadline, so the cancelled and
// timed-out command must not be reported as a rejected recipe input.
const ALM_ABORTED_ERROR_NAMES: readonly string[] = [
    'RALLAR_BLACK_BOX_ABORTED',
    'RALLAR_BLACK_BOX_TIMEOUT'
];

/**
 * The page ends a reply or subscription wait this long before the command's own budget, so a timeout comes back as
 * the command's value instead of losing the race to the adapter's abort.
 */
export const ALM_PAGE_WAIT_RESPONSE_MARGIN_MS = 250;

const ALM_DIAGNOSTIC_SOURCE = 'browser-adapter';

export async function dispatchAlmBrowserCommand(
    port: RallarBlackBoxAlmBrowserPort,
    command: RallarBlackBoxAlmCommandWithId,
    context: RallarBlackBoxTestCommandContext
): Promise<RallarBlackBoxTestCommandOutcome> {
    switch (command.kind) {
        case 'messages.send':
            return await sendAlmMessage({ port, command, context });
        case 'messages.observe':
        case 'messages.cancel':
        case 'messages.receipts':
            return await readAlmDelivery({ port, command, context });
        case 'messages.received':
            return await countAlmReceivedMessages({ port, command, context });
        case 'messages.control':
            return await submitAlmControl({ port, command, context });
        case 'messages.awaitReply':
            return await awaitAlmReply({ port, command, context });
        case 'messages.reply':
            return await replyToAlmMessage({ port, command, context });
        case 'messages.subscribe':
        case 'messages.unsubscribe':
            return await changeAlmTopicSubscription({ port, command, context });
        case 'messages.subscriptions':
            return await readAlmTopicSubscriptions({ port, command, context });
        case 'fault.inject':
            return await injectAlmFault({ port, command, context });
        case 'storage.counters':
            return await readAlmStorageCounters({ port, command, context });
        case 'agent.reload':
            return requestAlmAgentReload({ port, command, context });
    }
}

function sendAlmMessage(
    input: AlmBrowserCommandInput<'messages.send'>
): Promise<RallarBlackBoxTestCommandOutcome> {
    const command = input.command;
    const connection = input.port.resolveConnection(command, input.context);
    const send = {
        ...input.port.resolveCommandFields(command, input.context),
        connection,
        timeoutMs: readAlmWaitTimeoutMs(command, input.port.now)
    };
    return runAlmRuntimeCommand({
        port: input.port,
        command,
        context: input.context,
        connection,
        topic: 'rallar.bb.messages.sent',
        invoke: (runtime) => readAlmSendResult(runtime, command, send)
    });
}

/** The send states what it observes, so a page that answers it with the other shape fails as an unusable result. */
async function readAlmSendResult(
    runtime: RallarBlackBoxBrowserRallarRuntime,
    command: AlmBrowserCommandInput<'messages.send'>['command'],
    send: RallarBlackBoxTestRecord
): Promise<
    | RallarBlackBoxTestMessagesReplayResultValue
    | RallarBlackBoxTestMessagesSendResultValue
    | RallarBlackBoxTestMessagesCallRefusalResultValue
> {
    if ('replayOnCarrier' in command) {
        return decodeAlmMessagesReplayResultValue(await runtime.sendMessage(send));
    }
    const result = await runtime.sendMessage({ ...send, handleId: command.handleId ?? command.commandId });
    return command.observe === 'call-refused'
        ? decodeAlmMessagesCallRefusalResultValue(result)
        : decodeAlmMessagesSendResultValue(result);
}

/** A send refused at its call names no message: only its handle, its carrier and each issue's path and code cross. */
function decodeAlmMessagesCallRefusalResultValue(value: unknown): RallarBlackBoxTestMessagesCallRefusalResultValue {
    const record = decodeAlmRuntimeRecord(value);
    const path = 'messages.send call refusal result';
    const carrier = RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesCarrier.find((known) => known === record.carrier);
    const issues = record.callRefusal;
    if (carrier === undefined) {
        throw toAlmInvalidRuntimeResultError(`${path}.carrier`);
    }
    if (!Array.isArray(issues)) {
        throw toAlmInvalidRuntimeResultError(`${path}.callRefusal`);
    }
    return {
        handleId: requireAlmStringField(record, path, 'handleId'),
        carrier,
        callRefusal: issues.map((issue, index) => {
            const stated = decodeAlmRuntimeRecord(issue);
            const issuePath = `${path}.callRefusal.${index}`;
            return {
                path: requireAlmStringField(stated, issuePath, 'path'),
                code: requireAlmStringField(stated, issuePath, 'code')
            };
        })
    };
}

function submitAlmControl(
    input: AlmBrowserCommandInput<'messages.control'>
): Promise<RallarBlackBoxTestCommandOutcome> {
    const connection = input.port.resolveConnection(input.command, input.context);
    const references = resolveAlmControlReferences(input.command, input.context.state().resultCache);
    const control = {
        ...input.port.resolveCommandFields(input.command, input.context),
        ...references.right,
        connection
    };
    return runAlmRuntimeCommand({
        port: input.port,
        command: input.command,
        context: input.context,
        connection,
        topic: 'rallar.bb.messages.control',
        invoke: async (runtime) =>
            references.fold(
                (message) => Promise.reject(new TypeError(message)),
                async () => decodeAlmMessagesControlResultValue(await runtime.submitControl(control))
            )
    });
}

function awaitAlmReply(
    input: AlmBrowserCommandInput<'messages.awaitReply'>
): Promise<RallarBlackBoxTestCommandOutcome> {
    const connection = input.port.resolveConnection(input.command, input.context);
    const wait = {
        ...input.port.resolveCommandFields(input.command, input.context),
        connection,
        timeoutMs: Math.max(0, readAlmWaitTimeoutMs(input.command, input.port.now) - ALM_PAGE_WAIT_RESPONSE_MARGIN_MS)
    };
    return runAlmRuntimeCommand({
        port: input.port,
        command: input.command,
        context: input.context,
        connection,
        topic: 'rallar.bb.messages.reply_awaited',
        invoke: async (runtime) => decodeAlmMessagesAwaitReplyResultValue(await runtime.awaitReply(wait))
    });
}

function replyToAlmMessage(
    input: AlmBrowserCommandInput<'messages.reply'>
): Promise<RallarBlackBoxTestCommandOutcome> {
    const connection = input.port.resolveConnection(input.command, input.context);
    const reply = { ...input.port.resolveCommandFields(input.command, input.context), connection };
    return runAlmRuntimeCommand({
        port: input.port,
        command: input.command,
        context: input.context,
        connection,
        topic: 'rallar.bb.messages.replied',
        invoke: async (runtime) => decodeAlmMessagesReplyResultValue(await runtime.reply(reply))
    });
}

/** A subscribe returns once its token leaves `pending` or the page's share of the budget ends, whichever is first. */
function changeAlmTopicSubscription(
    input: AlmBrowserCommandInput<AlmTopicSubscriptionKind>
): Promise<RallarBlackBoxTestCommandOutcome> {
    const kind = input.command.kind;
    const connection = input.port.resolveConnection(input.command, input.context);
    const token = {
        ...input.port.resolveCommandFields(input.command, input.context),
        connection,
        timeoutMs: Math.max(0, readAlmWaitTimeoutMs(input.command, input.port.now) - ALM_PAGE_WAIT_RESPONSE_MARGIN_MS)
    };
    return runAlmRuntimeCommand({
        port: input.port,
        command: input.command,
        context: input.context,
        connection,
        topic: ALM_TOPIC_SUBSCRIPTION_TOPICS[kind],
        invoke: async (runtime) =>
            decodeAlmTopicSubscriptionResultValue(
                kind === 'messages.subscribe'
                    ? await runtime.subscribeTopic(token)
                    : await runtime.unsubscribeTopic(token),
                `${kind} result`
            )
    });
}

function readAlmTopicSubscriptions(
    input: AlmBrowserCommandInput<'messages.subscriptions'>
): Promise<RallarBlackBoxTestCommandOutcome> {
    const connection = input.port.resolveConnection(input.command, input.context);
    const read = { ...input.port.resolveCommandFields(input.command, input.context), connection };
    return runAlmRuntimeCommand({
        port: input.port,
        command: input.command,
        context: input.context,
        connection,
        topic: 'rallar.bb.messages.subscriptions',
        invoke: async (runtime) => decodeAlmMessagesSubscriptionsResultValue(await runtime.readTopicSubscriptions(read))
    });
}

function readAlmDelivery(
    input: AlmBrowserCommandInput<AlmDeliveryKind>
): Promise<RallarBlackBoxTestCommandOutcome> {
    const kind = input.command.kind;
    const connection = input.port.resolveConnection(input.command, input.context);
    const handle = {
        ...input.port.resolveCommandFields(input.command, input.context),
        connection,
        handleId: input.command.handleId,
        ...(kind === 'messages.observe'
            ? { timeoutMs: readAlmWaitTimeoutMs(input.command, input.port.now) }
            : {})
    };
    return runAlmRuntimeCommand({
        port: input.port,
        command: input.command,
        context: input.context,
        connection,
        topic: ALM_DELIVERY_TOPICS[kind],
        invoke: (runtime) => readAlmDeliveryObservation(runtime, kind, handle)
    });
}

async function readAlmDeliveryObservation(
    runtime: RallarBlackBoxBrowserRallarRuntime,
    kind: AlmDeliveryKind,
    handle: RallarBlackBoxTestRecord
): Promise<RallarBlackBoxTestMessagesObserveResultValue> {
    switch (kind) {
        case 'messages.cancel':
            return decodeAlmDeliveryResultValue(await runtime.cancelDelivery(handle));
        case 'messages.receipts':
            return decodeAlmDeliveryResultValue(await runtime.readReceipts(handle));
        default:
            return decodeAlmDeliveryResultValue(await runtime.observeDelivery(handle));
    }
}

/**
 * A transport fault may match one message by the id its send returned, so `match.msgId` may name a
 * `{resultCache.<commandId>.<path>}` token, as a raw control's identities do.
 */
function injectAlmFault(
    input: AlmBrowserCommandInput<'fault.inject'>
): Promise<RallarBlackBoxTestCommandOutcome> {
    const command = input.command;
    const fault = input.port.resolveCommandFields(command, input.context);
    const match = command.carrier === 'product-socket'
        ? Either.ofRight<string, RallarBlackBoxTestRecord>({})
        : resolveAlmFaultMatchReferences(command, input.context.state().resultCache)
            .mapRight((resolved): RallarBlackBoxTestRecord => ({ match: resolved }));
    return runAlmRuntimeCommand({
        port: input.port,
        command,
        context: input.context,
        connection: undefined,
        topic: 'rallar.bb.fault.injected',
        invoke: async (runtime) =>
            match.fold(
                (message) => Promise.reject(new TypeError(message)),
                async (resolved) =>
                    decodeAlmFaultInjectResultValue(await runtime.injectFault({ ...fault, ...resolved }), command)
            )
    });
}

/** A storage or product-socket fault acts on no frame, so only a transport fault's page answer is read. */
function decodeAlmFaultInjectResultValue(
    value: unknown,
    command: Pick<RallarBlackBoxTestFaultInjectCommand, 'faultId' | 'carrier'>
): RallarBlackBoxTestFaultInjectResultValue {
    if (command.carrier === 'storage' || command.carrier === 'product-socket') {
        return { faultId: command.faultId, injected: true };
    }
    const acted = decodeTransportFaultActedCounts(value);
    if (acted.right === undefined) {
        throw toAlmInvalidRuntimeResultError(`fault.inject result (${acted.left})`);
    }
    return { faultId: command.faultId, injected: true, acted: acted.right };
}

function readAlmStorageCounters(
    input: AlmBrowserCommandInput<'storage.counters'>
): Promise<RallarBlackBoxTestCommandOutcome> {
    const counters = input.port.resolveCommandFields(input.command, input.context);
    return runAlmRuntimeCommand({
        port: input.port,
        command: input.command,
        context: input.context,
        connection: undefined,
        topic: 'rallar.bb.storage.counters',
        invoke: async (runtime) =>
            decodeAlmStorageCountersResultValue(await runtime.readStorageCounters(counters), counters.reset === true)
    });
}

/**
 * The control client intercepts `agent.reload` before it reaches this adapter, so reaching here
 * means the surface cannot reload: the request is recorded as a warning rather than a silent pass.
 */
function requestAlmAgentReload(
    input: AlmBrowserCommandInput<'agent.reload'>
): RallarBlackBoxTestCommandOutcome {
    const readyTimeoutMs = input.command.readyTimeoutMs;
    recordAlmDiagnostic({
        context: input.context,
        command: input.command,
        connection: undefined,
        topic: 'rallar.bb.agent.reload_requested',
        severity: 'warning',
        message: 'This runtime surface does not reload; the request was recorded only.',
        value: { readyTimeoutMs }
    });
    return {
        status: 'ok',
        value: { requested: true, readyTimeoutMs },
        nextStatus: input.context.state().status
    };
}

async function runAlmRuntimeCommand<T extends RallarBlackBoxRuntimeDiagnosticEvidence>(
    input: RunAlmRuntimeCommandInput<T>
): Promise<RallarBlackBoxTestCommandOutcome> {
    const abort = input.port.commandAbortScope(input.command, input.context);
    try {
        const value = await input.port.withAbort(
            input.invoke(input.port.requireRuntime()),
            abort.signal
        );
        recordAlmDiagnostic({
            context: input.context,
            command: input.command,
            connection: input.connection,
            topic: input.topic,
            severity: 'info',
            message: undefined,
            value
        });
        return { status: 'ok', value, nextStatus: input.context.state().status };
    }
    catch (caught) {
        return toAlmFailureOutcome({
            context: input.context,
            command: input.command,
            connection: input.connection,
            topic: input.topic,
            error: toError(caught)
        });
    }
    finally {
        abort.cleanup();
    }
}

async function countAlmReceivedMessages(
    input: AlmBrowserCommandInput<'messages.received'>
): Promise<RallarBlackBoxTestCommandOutcome> {
    const command = input.command;
    const clock = command.clockFrom === undefined
        ? undefined
        : resolveClockFromReference(command.clockFrom, input.context.state().resultCache);
    if (clock?.left !== undefined) {
        return clock.left;
    }
    const connection = input.port.resolveConnection(command, input.context);
    const abort = input.port.commandAbortScope(command, input.context);
    try {
        const { outcome, summary } = await readAlmReceivedJudgement(
            input,
            { connection, clock: clock?.right },
            abort.signal
        );
        // The copy list is unbounded, so only the result carries it; the diagnostic stays a fixed-size summary.
        recordAlmDiagnostic({
            context: input.context,
            command,
            connection,
            topic: 'rallar.bb.messages.received',
            severity: outcome.status === 'ok' ? 'info' : 'error',
            message: undefined,
            value: summary
        });
        return outcome;
    }
    catch (caught) {
        return toAlmFailureOutcome({
            context: input.context,
            command,
            connection,
            topic: 'rallar.bb.messages.received',
            error: toError(caught)
        });
    }
    finally {
        abort.cleanup();
    }
}

/** What the agent reads a count's copies by, resolved before the count waits. */
interface AlmReceivedReadingContext {
    readonly connection: string;
    /** `undefined` when the command names no `clockFrom`. */
    readonly clock: RallarBlackBoxClockReading | undefined;
}

/** Watches the event log for the command's window, then judges the copies it retains and reads what else it names. */
async function readAlmReceivedJudgement(
    { port, command, context }: AlmBrowserCommandInput<'messages.received'>,
    { connection, clock }: AlmReceivedReadingContext,
    signal: AbortSignal | undefined
): Promise<AlmReceivedJudgement> {
    const { arrivals, stalled } = await observeAlmMatchingMessages({
        port,
        context,
        holdFullWindow: command.absent === true,
        count: command.count,
        match: { connection, typeId: command.typeId, msgId: command.msgId },
        deadlineEpochMs: computeWaitDeadlineEpochMs(
            { timeoutMs: command.windowMs, deadlineEpochMs: command.deadlineEpochMs },
            port.now()
        ),
        stallMs: command.stallMs,
        signal
    });
    const copies = arrivals.map(({ copy }) => copy);
    return toAlmReceivedOutcome({
        command,
        received: copies.map((copy) =>
            decodeAlmReceivedMessageIdentity(copy).fold(
                (field) => {
                    throw toAlmInvalidRuntimeResultError(`messages.received event.data.${field}`);
                },
                (identity) => identity
            )
        ),
        ascending: command.ascendingBy === undefined
            ? undefined
            : computeAlmPayloadFieldAscends(copies, command.ascendingBy),
        sampleAge: command.ageFrom === undefined
            ? undefined
            : computeAlmReceivedSampleAge(arrivals, command.ageFrom, clock),
        stalled,
        currentStatus: context.state().status
    });
}

function readAlmWaitTimeoutMs(
    command: RallarBlackBoxAlmCommandWithId,
    now: () => number
): number {
    const nowEpochMs = now();
    return Math.max(0, computeWaitDeadlineEpochMs(command, nowEpochMs) - nowEpochMs);
}

function recordAlmDiagnostic<T extends RallarBlackBoxRuntimeDiagnosticEvidence>(
    input: RecordAlmDiagnosticInput<T>
): void {
    input.context.recordEvent({
        kind: 'diagnostic',
        topic: input.topic,
        commandId: input.command.commandId,
        connection: input.connection,
        severity: input.severity,
        payload: toRallarBlackBoxRuntimeDiagnostic({
            topic: input.topic,
            severity: input.severity,
            commandId: input.command.commandId,
            connection: input.connection,
            message: input.message,
            detail: input.value,
            payload: input.value,
            source: ALM_DIAGNOSTIC_SOURCE
        })
    });
}

function toAlmFailureOutcome(input: AlmFailureOutcomeInput): RallarBlackBoxTestCommandOutcome {
    const code = toAlmErrorCode(input.error);
    const value = { kind: input.command.kind, code, message: input.error.message };
    recordAlmDiagnostic({
        context: input.context,
        command: input.command,
        connection: input.connection,
        topic: input.topic,
        severity: 'error',
        message: input.error.message,
        value
    });
    return {
        status: 'failed',
        value,
        error: { code, message: input.error.message, details: value },
        nextStatus: 'failed'
    };
}

function toAlmErrorCode(error: Error): string {
    if (ALM_ABORTED_ERROR_NAMES.includes(error.name)) {
        return ALM_ERROR_CODES.commandAborted;
    }
    return error.name === ALM_ERROR_CODES.invalidRuntimeResult
        ? ALM_ERROR_CODES.invalidRuntimeResult
        : toAlmPageRuntimeErrorCode(error.message);
}

/** Any page runtime rejection without one of these prefixes is a rejected recipe input. */
function toAlmPageRuntimeErrorCode(message: string): string {
    const prefixed = ALM_PAGE_RUNTIME_ERROR_CODE_KEYS.find((key) =>
        message.startsWith(BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES[key])
    );
    return prefixed === undefined ? ALM_ERROR_CODES.invalidCommandInput : ALM_ERROR_CODES[prefixed];
}
