import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { AtMostOnceRuns } from '@shared/cache/at-most-once-runs.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { WebSocketServerMessageContext } from '@shared/services/queue-message-callbacks.ts';
import type { WsServerLiveSendResult } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import type { RTC_SIGNALING_STAGES, RtcSignalingQueryDetails } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import {
    recordRallarTiming,
    type RallarTimingSink,
    type RallarTimingStatus
} from '../observability/timing.ts';
import { encodeLiveWsNotice } from '../queue-pubsub/live-ws-notice.ts';
import type { RallarServerWsRouterOptions } from '../websocket/router/rallar-server-ws-router-contracts.ts';
import { decideRouteRule, getRouteRule } from '../websocket/session-route/route-rule-experiment.ts';
import { decodeRtcSignalingRoute } from './decode-rtc-signaling-route.ts';
import { isInstanceLocalRtcSignal } from './is-instance-local-rtc-signal.ts';

/** Invokes one dispatch in an isolated query scope. The same scope remains active until its timing row is recorded. */
export interface RtcSignalingQueryTiming {
    run<T>(action: () => Promise<T>): Promise<T>;
    getDetails(): RtcSignalingQueryDetails | undefined;
}

export interface InstallRtcSignalingWsTopicInput {
    readonly service: WsQueueBoxServerService;
    readonly publication: RallarServerWsRouterOptions['livePublication'];
    /**
     * Whether a socket here is its session's current connection generation. A signal only a stale socket here took
     * is published too: the session's live socket may be on another instance.
     */
    readonly readConnectionCurrentness: (connection: ConnectionContext) => Promise<boolean>;
    readonly nowEpochMs: () => number;
    /**
     * Receives one `rtc-signaling-relay` row per hand-over of a signal, named for where that hand-over left it and
     * timed from its dispatch: a copy handed again has a row for each hand-over. The `ws-receipt` row of the same
     * `msgId` dates its receipt.
     */
    readonly timing: RallarTimingSink | undefined;
    readonly queryTiming?: RtcSignalingQueryTiming;
}

interface RelayRtcSignalingMessageInput extends InstallRtcSignalingWsTopicInput {
    readonly message: ALMessage;
    readonly entry: ResourceEntry;
    readonly context: WebSocketServerMessageContext;
    readonly recipientSessionId: string;
    /**
     * The sockets here a signal was written to, by signal and connection generation. The lane hands a copy again when
     * its dispatch fails after that write, at the read, at the publication or in an observer the lane calls after the
     * relay, and that copy is not written twice.
     */
    readonly writtenSockets: AtMostOnceRuns<string>;
}

interface PublishRtcSignalingNoticeInput {
    readonly relay: RelayRtcSignalingMessageInput;
    readonly publication: NonNullable<RallarServerWsRouterOptions['livePublication']>;
    readonly scope: StateScope;
    readonly expiresAtMs: number;
}

/** Boundaries reached by one dispatch, including a stage whose effect throws. */
interface RtcSignalingRelayAttempt {
    readonly relay: RelayRtcSignalingMessageInput;
    readonly dispatchedAtMs: number;
    sent: Pick<WsServerLiveSendResult, 'sentCount' | 'recipientCount'>;
    operation: RtcSignalingRelayOperation;
    currentnessStartedAtMs: number | undefined;
    publicationStartedAtMs: number | undefined;
}

type RtcSignalingRelayOperation = typeof RTC_SIGNALING_STAGES.relay[number];

interface RtcSignalWrittenHere {
    readonly sent: Pick<WsServerLiveSendResult, 'sentCount' | 'recipientCount'>;
    /** The socket here known to hold the signal, written now or by an earlier hand-over; none when none took it. */
    readonly holder: ConnectionContext | undefined;
}

/** Past it the write remembered first is forgotten, and a copy of that signal handed again is written again. */
const RTC_SIGNALING_WRITTEN_SOCKET_KEYS = 4_096;

export function installRtcSignalingWsTopic(input: InstallRtcSignalingWsTopicInput): void {
    const writtenSockets = new AtMostOnceRuns<string>({ maxKeys: RTC_SIGNALING_WRITTEN_SOCKET_KEYS });
    input.service.onInboxMessageDo(AppTopics.rtcSignaling, {
        onMessage: (
            message: ALMessage,
            entry: ResourceEntry,
            context: WebSocketServerMessageContext
        ): Promise<void> => {
            if (message.route.topicId !== AppTopics.rtcSignaling) {
                return Promise.resolve();
            }
            const route = decodeRtcSignalingRoute(message);
            if (route.left) {
                throw new TypeError(route.left.message);
            }
            if (route.right) {
                const relay = {
                    ...input,
                    message,
                    entry,
                    context,
                    recipientSessionId: route.right.toId,
                    writtenSockets
                };
                return input.timing && input.queryTiming
                    ? input.queryTiming.run(() => relayRtcSignalingMessage(relay))
                    : relayRtcSignalingMessage(relay);
            }
            return Promise.resolve();
        }
    });
}

/** Relays one hand-over of a signal and records its timing row, whether the relay returns or throws. */
async function relayRtcSignalingMessage(relay: RelayRtcSignalingMessageInput): Promise<void> {
    const scope = relay.context.source.kind === 'ws-client' ? relay.context.source.authenticatedScope : undefined;
    if (!scope) {
        throw new TypeError('Admitted RTC signaling has no authenticated source scope.');
    }
    const attempt: RtcSignalingRelayAttempt = {
        relay,
        dispatchedAtMs: relay.nowEpochMs(),
        sent: { recipientCount: 0, sentCount: 0 },
        operation: 'undelivered',
        currentnessStartedAtMs: undefined,
        publicationStartedAtMs: undefined
    };
    let status: RallarTimingStatus = 'ok';
    let publicationError: Error | undefined;
    try {
        await relayRtcSignalingAttempt(attempt, scope);
    }
    catch (error) {
        status = 'error';
        if (attempt.operation === 'cluster-notice') {
            publicationError = toError(error);
        }
        throw error;
    }
    finally {
        if (relay.timing) {
            recordRtcSignalingRelayTiming(attempt, status, publicationError);
        }
    }
}

/**
 * A recipient connected here is sent the signal at once. A signal that reached no current socket here is published for
 * the other instances, whose subscribers skip this publisher's own notices, so a live socket receives it once. Without
 * a publication nothing reads the socket's currentness.
 */
async function relayRtcSignalingAttempt(attempt: RtcSignalingRelayAttempt, scope: StateScope): Promise<void> {
    const { relay } = attempt;
    const expiresAtMs = relay.entry.audit.expiryTs.epochMilliseconds;
    if (expiresAtMs <= attempt.dispatchedAtMs) {
        attempt.operation = 'expired-before-dispatch';
        return;
    }
    if (getRouteRule() !== 'today') {
        await relayRtcSignalingAttemptByRouteRule(attempt, scope, expiresAtMs);
        return;
    }
    const here = writeRtcSignalHereOnce(relay, scope, expiresAtMs);
    attempt.sent = here.sent;
    if (here.sent.sentCount > 0) {
        attempt.operation = 'local-send';
    }
    if (!relay.publication) {
        return;
    }
    if (here.holder !== undefined) {
        attempt.currentnessStartedAtMs = relay.timing ? relay.nowEpochMs() : undefined;
        if (await relay.readConnectionCurrentness(here.holder)) {
            return;
        }
    }
    attempt.operation = 'cluster-notice';
    attempt.publicationStartedAtMs = relay.timing ? relay.nowEpochMs() : undefined;
    await publishRtcSignalingNotice({ relay, publication: relay.publication, scope, expiresAtMs });
}

/**
 * EXPERIMENT (route rule, never merge). The view decides before anything is written: a socket here that is the
 * session's connection takes the signal and nothing is published; one whose route is uncertain takes nothing and
 * nothing is published; with no such socket here the signal is published and nothing is written here. No database read.
 */
async function relayRtcSignalingAttemptByRouteRule(
    attempt: RtcSignalingRelayAttempt,
    scope: StateScope,
    expiresAtMs: number
): Promise<void> {
    const { relay } = attempt;
    const socket = relay.context.server.connections.get(relay.recipientSessionId);
    const decision = decideRouteRule(relay.recipientSessionId, socket, 'relay');
    if (decision === 'write') {
        attempt.sent = writeRtcSignalHereOnce(relay, scope, expiresAtMs).sent;
        if (attempt.sent.sentCount > 0) {
            attempt.operation = 'local-send';
        }
        return;
    }
    if (decision === 'refuse' || !relay.publication) {
        return;
    }
    attempt.operation = 'cluster-notice';
    attempt.publicationStartedAtMs = relay.timing ? relay.nowEpochMs() : undefined;
    await publishRtcSignalingNotice({ relay, publication: relay.publication, scope, expiresAtMs });
}

/**
 * Writes the signal to the recipient's socket here, unless an earlier hand-over of this copy already wrote that
 * socket: the copy is then reported as taken by that one socket, one recipient and one sent, and is not written again.
 */
function writeRtcSignalHereOnce(
    relay: RelayRtcSignalingMessageInput,
    scope: StateScope,
    expiresAtMs: number
): RtcSignalWrittenHere {
    const socket = relay.context.server.connections.get(relay.recipientSessionId);
    const writtenKey = socket === undefined ? undefined : toWrittenSocketKey(relay.message, socket);
    if (writtenKey !== undefined && relay.writtenSockets.isKnown(writtenKey)) {
        return { sent: { recipientCount: 1, sentCount: 1 }, holder: socket };
    }
    const sent = sendRtcSignalHere(relay, scope, expiresAtMs);
    if (sent.sentCount === 0) {
        return { sent, holder: undefined };
    }
    if (writtenKey !== undefined) {
        relay.writtenSockets.note(writtenKey);
    }
    return { sent, holder: socket };
}

/** One signal on one connection generation: a session that reconnects here has a socket the signal was not written to. */
function toWrittenSocketKey(message: ALMessage, socket: ConnectionContext): string {
    return JSON.stringify([socket.id, socket.generationId, message.id.senderId, message.id.msgId]);
}

function sendRtcSignalHere(
    relay: RelayRtcSignalingMessageInput,
    scope: StateScope,
    expiresAtMs: number
): WsServerLiveSendResult {
    const sent = relay.service.sendToTargetsWithResult({
        message: relay.message,
        sentPositions: null,
        expiresAtMs,
        recipientSessionIds: [relay.recipientSessionId],
        inboundScope: scope,
        recipientScope: scope,
        requireAuthenticatedRecipient: true
    });
    if (sent.failedCount > 0) {
        console.error(`Local RTC signaling send failed for ${sent.failedCount} recipients.`);
    }
    return sent;
}

/**
 * A notice carries the signal inline whenever it fits. Only a signal admitted to the shared store may travel by its
 * inbound key: an instance-local one is in no store another instance reads.
 */
async function publishRtcSignalingNotice(input: PublishRtcSignalingNoticeInput): Promise<void> {
    const { relay, publication } = input;
    const encoded = encodeLiveWsNotice({
        channel: publication.channel,
        publisherId: publication.publisherId,
        expiresAtMs: input.expiresAtMs,
        message: relay.message,
        scope: input.scope,
        audience: { mode: 'peer', recipientSessionIds: [relay.recipientSessionId] },
        inbound: {
            namespace: relay.service.getInboundNamespace(),
            reference: { senderId: relay.message.id.senderId, msgId: relay.message.id.msgId }
        }
    });
    if (encoded.kind === 'oversize') {
        throw new TypeError(`Admitted RTC signaling notice is oversized (${encoded.inlineBytes} bytes).`);
    }
    if (encoded.kind === 'inbound-key' && isInstanceLocalRtcSignal(relay.message)) {
        throw new TypeError('Instance-local RTC signaling does not fit an inline notice.');
    }
    await publication.transport.publish(encoded.notice);
}

function recordRtcSignalingRelayTiming(
    attempt: RtcSignalingRelayAttempt,
    status: RallarTimingStatus,
    publicationError: Error | undefined
): void {
    const { relay, sent, operation, dispatchedAtMs, currentnessStartedAtMs, publicationStartedAtMs } = attempt;
    const end = relay.nowEpochMs();
    const socketEnd = currentnessStartedAtMs ?? publicationStartedAtMs ?? end;
    const currentnessEnd = publicationStartedAtMs ?? end;
    recordRallarTiming({
        sink: relay.timing,
        event: {
            component: 'rtc-signaling-relay',
            operation,
            sessionId: relay.recipientSessionId,
            traceId: relay.message.id.traceId,
            details: {
                ...readRelayQueryDetails(relay.queryTiming),
                msgId: relay.message.id.msgId,
                senderId: relay.message.id.senderId,
                recipientCount: sent.recipientCount,
                sentCount: sent.sentCount,
                ...(operation === 'expired-before-dispatch'
                    ? {}
                    : { socketSendMs: Math.max(0, socketEnd - dispatchedAtMs) }),
                ...(currentnessStartedAtMs === undefined
                    ? {}
                    : { currentnessMs: Math.max(0, currentnessEnd - currentnessStartedAtMs) }),
                ...(publicationStartedAtMs === undefined
                    ? {}
                    : { publicationMs: Math.max(0, end - publicationStartedAtMs) })
            }
        },
        status,
        durationMs: Math.max(0, end - dispatchedAtMs),
        ...(publicationError === undefined ? {} : { error: publicationError })
    });
}

function readRelayQueryDetails(queryTiming: RtcSignalingQueryTiming | undefined): RtcSignalingQueryDetails | undefined {
    try {
        return queryTiming?.getDetails();
    }
    catch {
        // A diagnostic read must never replace a relay outcome or cause a second delivery.
        return undefined;
    }
}
