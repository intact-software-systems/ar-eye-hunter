import { AL_TRACE_ID_HTTP_HEADER } from '@shared/al-contracts/trace/al-trace-id.ts';

import type { RallarBlackBoxDistributedGroupRef } from '../../distributed-run.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestHttpRequestCommand,
    RallarBlackBoxTestRtcConnectCommand
} from '../../rallar-black-box-test-contracts.ts';

import {
    CONNECT_READINESS_TIMEOUT_MS,
    CONNECT_TIMEOUT_MS,
    RESPONSE_MARGIN_MS,
    STATS_TIMEOUT_MS,
    toBudgetMs
} from './alm-conformance-budgets.ts';
import type { AlmConformanceCarrier } from './alm-conformance-carriers.ts';
import { toResultAssertion } from './alm-conformance-message-commands.ts';
import { isAlmRecipientRole, type AlmConformanceRole } from './alm-conformance-roles.ts';
import type { AlmConformanceStepInput } from './alm-conformance-scenario-definition.ts';
import {
    toCommandId,
    toConnectionName,
    toRoomRef,
    toScenarioTopicId,
    toScenarioTypeId
} from './alm-conformance-step-identities.ts';
import { isAlmToldSkipRecorded, isAlmTrackBreakListenerInstalled } from './cell/alm-cell-told-skip-waits.ts';
import { toAlmCellRequestId } from './cell/to-alm-cell-request-id.ts';
import { toWaitHistoryMetadata, type AlmWaitHistory } from './cell/to-cell-history-marked-commands.ts';

const ENSURE_TIMEOUT_MS = 5_000;
const CONNECT_READINESS_INTERVAL_MS = 100;

export type AlmConformanceSelfMembershipStatus = 'active' | 'left';

/** Each names one mutation request of a role in a scenario, so a re-run replays it rather than writing twice. */
type AlmConformanceEnsureRequest = 'group' | 'member' | 'leave-roster' | 'leave-traced' | 'rejoin-traced';

interface AlmConformanceSelfMembershipWrite {
    readonly commandName: string;
    readonly requestName: AlmConformanceEnsureRequest;
    readonly purpose: string;
}

interface AlmConformanceSelfMembershipWriteInput {
    readonly step: AlmConformanceStepInput;
    readonly status: AlmConformanceSelfMembershipStatus;
    readonly write: AlmConformanceSelfMembershipWrite;
    /** The request's own headers; undefined sends none beyond the page's authentication. */
    readonly headers: Readonly<Record<string, string>> | undefined;
}

const SELF_MEMBERSHIP_WRITES: Readonly<Record<AlmConformanceSelfMembershipStatus, AlmConformanceSelfMembershipWrite>> =
    {
        active: {
            commandName: 'ensure-member',
            requestName: 'member',
            purpose: 'Ensure the logged-in browser client is an active group member before the ALM carrier connects.'
        },
        left: {
            commandName: 'leave-roster',
            requestName: 'leave-roster',
            purpose: 'Leave the group, so its roster version advances.'
        }
    };

/** Their own requests: the scenario's prologue already ensures the member under the untraced one. */
const TRACED_SELF_MEMBERSHIP_WRITES: Readonly<
    Record<AlmConformanceSelfMembershipStatus, AlmConformanceSelfMembershipWrite>
> = {
    active: {
        commandName: 'rejoin-traced',
        requestName: 'rejoin-traced',
        purpose: 'Rejoin the group under the request trace, so the member delta the server publishes carries it.'
    },
    left: {
        commandName: 'leave-traced',
        requestName: 'leave-traced',
        purpose: 'Leave the group under the request trace, so the member delta the server publishes carries it.'
    }
};

/** A connect that keeps the auth session its document already holds: no credentials, so it never signs in afresh. */
export const RESTORED_SESSION_RALLAR = { username: '', password: '', restoreSession: true } as const;

export function toEnsureGroupCommand(step: AlmConformanceStepInput): RallarBlackBoxTestCommand {
    const group = step.input.group;
    return {
        kind: 'http.request',
        commandId: toCommandId(step, 'ensure-group'),
        timeoutMs: toBudgetMs(ENSURE_TIMEOUT_MS, step.input.deadlineMs),
        metadata: {
            purpose: 'Ensure the backend group exists before the ALM carrier connects.',
            idempotent: true,
            group: toRoomRef(group)
        },
        request: {
            method: 'POST',
            path: `${toStatePrefix(group)}/groups/requests/${toAlmCellRequestId(step, 'group')}`,
            body: {
                groupId: group.groupId,
                displayName: group.groupId,
                kind: 'room',
                joinMode: 'open'
            }
        },
        response: {
            body: 'json',
            acceptedStatusCodes: [200, 201, 409]
        }
    };
}

/**
 * The member's own write through the self-service membership route, which takes `active` and `left` only. `active`
 * ensures the logged-in client is an active member before the carrier connects, a no-op for one that already is;
 * `left` leaves the group, which advances its roster and snapshot versions, and the next scenario's `active` joins it
 * again. A removed member could not rejoin itself.
 */
export function toSelfMembershipCommand(
    step: AlmConformanceStepInput,
    status: AlmConformanceSelfMembershipStatus
): RallarBlackBoxTestHttpRequestCommand {
    return toSelfMembershipWriteCommand({ step, status, write: SELF_MEMBERSHIP_WRITES[status], headers: undefined });
}

/**
 * {@link toSelfMembershipCommand} under its own request, sent with `x-request-id` so its writes carry `traceId`, and an
 * assertion that the response echoes it: the browser's `http.request` states no expected response header.
 */
export function toTracedSelfMembershipCommands(
    step: AlmConformanceStepInput,
    status: AlmConformanceSelfMembershipStatus,
    traceId: string
): readonly RallarBlackBoxTestCommand[] {
    const write = TRACED_SELF_MEMBERSHIP_WRITES[status];
    return [
        toSelfMembershipWriteCommand({ step, status, write, headers: { [AL_TRACE_ID_HTTP_HEADER]: traceId } }),
        toResultAssertion({
            step,
            name: `assert-${write.commandName}-echo`,
            resultName: write.commandName,
            field: `headers.${AL_TRACE_ID_HTTP_HEADER}`,
            operator: 'equals',
            expected: traceId
        })
    ];
}

function toSelfMembershipWriteCommand(
    { step, status, write, headers }: AlmConformanceSelfMembershipWriteInput
): RallarBlackBoxTestHttpRequestCommand {
    const group = step.input.group;
    return {
        kind: 'http.request',
        commandId: toCommandId(step, write.commandName),
        timeoutMs: toBudgetMs(ENSURE_TIMEOUT_MS, step.input.deadlineMs),
        metadata: {
            purpose: write.purpose,
            idempotent: true,
            group: toRoomRef(group)
        },
        request: {
            method: 'PUT',
            path: `${toStatePrefix(group)}/groups/${group.groupId}/members/{auth.clientId}` +
                `/requests/${toAlmCellRequestId(step, write.requestName)}`,
            ...(headers === undefined ? {} : { headers }),
            body: {
                status
            }
        },
        response: {
            body: 'json',
            acceptedStatusCodes: [200, 201]
        }
    };
}

export function toConnectCommand(step: AlmConformanceStepInput): RallarBlackBoxTestRtcConnectCommand {
    const input = step.input;
    const typeId = toScenarioTypeId(step);
    return {
        kind: 'rtc.connect',
        commandId: toCommandId(step, 'connect'),
        connection: toConnectionName(step),
        actor: '{auth.clientId}',
        roomId: input.group.groupId,
        applicationId: input.group.applicationId,
        workspaceId: input.group.workspaceId,
        roomRef: toRoomRef(input.group),
        transport: input.carrier === 'ws' ? 'messages.ws' : 'messages.rtc',
        rallar: {
            almDiagnostics: true,
            typeId,
            topicId: toScenarioTopicId(step),
            ...(step.messages.messageSelector === undefined
                ? {}
                : { messageSelector: { ...step.messages.messageSelector } }),
            ...(step.role === 'successor' ? RESTORED_SESSION_RALLAR : {}),
            ...(installsRecoveryOwner(step) ? { recoveryOwner: 'record' } : {}),
            ...(isAlmTrackBreakListenerInstalled(step) ? { trackBreakListener: 'record' } : {}),
            ...(step.messages.order === undefined ? {} : { channelOrder: step.messages.order })
        },
        timeoutMs: CONNECT_TIMEOUT_MS,
        ...(input.carrier === 'ws' || !waitsForReadyPeers(step) ? {} : {
            readiness: {
                minReadyPeers: step.connect?.minReadyPeers ?? toPeerCount(step.roles) - 1,
                timeoutMs: CONNECT_READINESS_TIMEOUT_MS,
                intervalMs: CONNECT_READINESS_INTERVAL_MS
            }
        })
    };
}

/** Only a recipient's channel receives, so only its connect installs the lane's recording owner. */
function installsRecoveryOwner(step: AlmConformanceStepInput): boolean {
    return step.input.recoveryOwner === 'record' && isAlmRecipientRole(step.role);
}

/**
 * The sender waits for every recipient, so the audience it freezes never misses one. In a three-agent scenario the
 * recipients do not wait: each one arms its own faults right after it connects, and the sender starts only after
 * that connect (D45).
 */
function waitsForReadyPeers(step: AlmConformanceStepInput): boolean {
    return step.role === 'sender' || !step.roles.includes('recipient-b');
}

/** The successor is a second page of the sender's session, so the two are one peer. */
function toPeerCount(roles: readonly AlmConformanceRole[]): number {
    return roles.filter((role) => role !== 'successor').length;
}

export function toStatsCommand(step: AlmConformanceStepInput, name: string): RallarBlackBoxTestCommand {
    return {
        kind: 'stats',
        commandId: toCommandId(step, name),
        timeoutMs: toBudgetMs(STATS_TIMEOUT_MS, step.input.deadlineMs)
    };
}

/**
 * The browser fills an omitted TTL with 30 seconds. The absence proof, the end of the old document, and one
 * reserved-work lease consume that before the next owner can submit, so an original that must survive its document
 * states a longer lifetime.
 */
const RECOVERY_MARGIN_MS = 60_000;

/**
 * The browser's store ids, `<prefix>:<sessionId>` (`browser-al-runtime-identity.ts`, which this browser-loaded catalog
 * cannot import). The session inbound store batches every engine round. An outbound store reports when its first work
 * batch runs, which for a store without work can be long after the connect or never before the document ends, so a
 * wait names the store that holds the original.
 */
export const RECOVERED_STORE_PREFIXES = {
    sessionInbound: 'browser-session-inbound',
    ws: 'browser-ws-client',
    rtc: 'browser-rtc-overlay',
    wsCheckpoint: 'browser-ws-client-checkpoint',
    rtcCheckpoint: 'browser-rtc-overlay-checkpoint'
} as const;

const STORAGE_TOPIC = 'rallar.browser.alm.storage';

export interface AlmConformanceRecoveredStore {
    readonly name: string;
    readonly storeIdPrefix: string;
    readonly lane: '' | '/ws';
    /** The connect whose result names the session the store id embeds. */
    readonly connectName: string;
    readonly timeoutMs: number;
    /** `page` when the named connect is a fresh document's first, a successor's or the one after a reload. */
    readonly historyFrom: AlmWaitHistory;
}

/** The absence window plus the time the next owner of the original needs before it can submit. */
export function toRecoveryTtlMs(deadlineMs: number): number {
    return deadlineMs - RESPONSE_MARGIN_MS + RECOVERY_MARGIN_MS;
}

/** The fallback carrier's hold hands the original to WS before its page ends, so only `rtc` leaves it in the overlay. */
export function toOriginalStorePrefix(carrier: AlmConformanceCarrier): string {
    return carrier === 'rtc' ? RECOVERED_STORE_PREFIXES.rtc : RECOVERED_STORE_PREFIXES.ws;
}

/** The checkpoint store of the lane that holds a held original at the end of its page, as {@link toOriginalStorePrefix}. */
export function toCheckpointStorePrefix(carrier: AlmConformanceCarrier): string {
    return carrier === 'rtc' ? RECOVERED_STORE_PREFIXES.rtcCheckpoint : RECOVERED_STORE_PREFIXES.wsCheckpoint;
}

/**
 * The one `recovery` a durable store, or one lane of a shared store, reports after its first work batch, matched in
 * its emitted key order (`kind`, `storeId`, `outcome`). The store id embeds the session the named connect restored,
 * read from that connect's result, and a shared store's lane follows it.
 */
export function toStoreRecoveryWait(
    step: AlmConformanceStepInput,
    store: AlmConformanceRecoveredStore
): RallarBlackBoxTestCommand {
    const sessionId = `{resultCache.${toCommandId(step, store.connectName)}.value.sessionId}`;
    return {
        kind: 'wait',
        commandId: toCommandId(step, store.name),
        match: {
            kind: 'diagnostic',
            topic: STORAGE_TOPIC,
            payloadPath: 'data',
            contains:
                `"kind":"recovery","storeId":"${store.storeIdPrefix}:${sessionId}${store.lane}","outcome":{"kind":"restored"`
        },
        timeoutMs: store.timeoutMs,
        ...toWaitHistoryMetadata(store.historyFrom)
    };
}

/** Both inbound lanes of the session store: every connect starts the RTC transport beside the socket, on any carrier. */
const SESSION_INBOUND_LANES = ['/ws', '/rtc'] as const;

/** Bounds the wait for a lane's first batch, which follows the connect by about one engine round once its page owns it. */
const INBOUND_START_UP_TIMEOUT_MS = 30_000;

/**
 * The page's inbound lanes finished their start-up look. Each lane of the session store reports its `recovery`, with
 * whatever outcome, at its first work batch, which follows the list of its session's conversations that the batch's
 * look reads first; so a storage window opened after these waits holds no start-up read. A lane runs no batch before
 * its page owns its work: where another tab holds that, the wait ends the cell at its timeout, before any window opens.
 * Only a run whose cells each connect their own page waits, which the lane marks by recording told skips on those
 * connects: the hosted combined recipe connects once, long before the cell, names no connect of the cell's own, and
 * records none (`trackBreakListener`).
 */
export function toInboundStartUpWaits(step: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    if (!isAlmToldSkipRecorded(step)) {
        return [];
    }
    const sessionId = `{resultCache.${toCommandId(step, 'connect')}.value.sessionId}`;
    return SESSION_INBOUND_LANES.map((lane) => ({
        kind: 'wait',
        commandId: toCommandId(step, `inbound-started${lane.replace('/', '-')}`),
        match: {
            kind: 'diagnostic',
            topic: STORAGE_TOPIC,
            payloadPath: 'data',
            contains: `"kind":"recovery","storeId":"${RECOVERED_STORE_PREFIXES.sessionInbound}:${sessionId}${lane}"`
        },
        timeoutMs: INBOUND_START_UP_TIMEOUT_MS
    }));
}

function toStatePrefix(group: RallarBlackBoxDistributedGroupRef): string {
    return `/api/state/apps/${group.applicationId}/workspaces/${group.workspaceId}`;
}
