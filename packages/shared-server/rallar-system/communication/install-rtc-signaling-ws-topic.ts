import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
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
import type { DecideSessionRouteDelivery } from '../websocket/session-route/session-route-delivery.ts';
import { decodeRtcSignalingRoute } from './decode-rtc-signaling-route.ts';
import { isInstanceLocalRtcSignal } from './is-instance-local-rtc-signal.ts';
import { isRtcSignalBetweenRoomMembers } from './is-rtc-signal-between-room-members.ts';

/** Invokes one dispatch in an isolated query scope. The same scope remains active until its timing row is recorded. */
export interface RtcSignalingQueryTiming {
    run<T>(action: () => Promise<T>): Promise<T>;
    getDetails(): RtcSignalingQueryDetails | undefined;
}

/** The cluster notice of a signal whose recipient has no connection here. */
type RtcSignalingPublication = Pick<
    NonNullable<RallarServerWsRouterOptions['livePublication']>,
    'transport' | 'channel' | 'publisherId'
>;

export interface InstallRtcSignalingWsTopicInput {
    readonly service: WsQueueBoxServerService;
    readonly publication: RtcSignalingPublication | undefined;
    /** Asked once for each hand-over, with the recipient's socket here, before anything is written or published. */
    readonly decideDelivery: DecideSessionRouteDelivery;
    /**
     * The current snapshot of the room a signal names, read once for each hand-over before the route is asked (D1256);
     * undefined when the store holds no such room.
     */
    readonly readRoom: (room: GroupRef) => Promise<GroupSnapshot | undefined>;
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
    readonly room: GroupRef;
    /**
     * The sockets here a signal was written to, by signal and connection generation. The lane hands a copy again when
     * its dispatch fails after that write, in an observer the lane calls after the relay, and that copy is not written
     * twice.
     */
    readonly writtenSockets: AtMostOnceRuns<string>;
}

interface PublishRtcSignalingNoticeInput {
    readonly relay: RelayRtcSignalingMessageInput;
    readonly publication: RtcSignalingPublication;
    readonly scope: StateScope;
    readonly expiresAtMs: number;
}

/** Boundaries reached by one dispatch, including a stage whose effect throws. */
interface RtcSignalingRelayAttempt {
    readonly relay: RelayRtcSignalingMessageInput;
    readonly dispatchedAtMs: number;
    sent: Pick<WsServerLiveSendResult, 'sentCount' | 'recipientCount'>;
    operation: RtcSignalingRelayOperation;
    publicationStartedAtMs: number | undefined;
    /** The queries the room read issued; undefined when none was observed. */
    roomReadQueryCount: number | undefined;
}

type RtcSignalingRelayOperation = typeof RTC_SIGNALING_STAGES.relay[number];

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
                    room: route.right.room,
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
        publicationStartedAtMs: undefined,
        roomReadQueryCount: undefined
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

/** Reads the room the signal names, once, and answers whether its sender and its recipient are current members. */
async function readRtcSignalBetweenRoomMembers(relay: RelayRtcSignalingMessageInput): Promise<boolean> {
    return isRtcSignalBetweenRoomMembers({
        room: relay.room,
        snapshot: await relay.readRoom(relay.room),
        senderSessionId: relay.message.id.senderId,
        recipientSessionId: relay.recipientSessionId,
        nowEpochMs: relay.nowEpochMs()
    });
}

/**
 * A signal names its room, and it is relayed only between current members of that room (D1256): the room is read once
 * on this process, the sender's, before the route is asked, and a signal that fails is neither written nor published.
 * The session route then decides before anything is written (D1254) and reads nothing. A recipient whose connection is
 * here is sent the signal at once and nothing is published. One with no connection here, or whose socket here did not
 * take the signal, has it published for the other instances, whose subscribers skip this publisher's own notices and
 * ask their own route. A signal for a connection held here is neither written nor published while this process's lease
 * is not valid; one for a recipient with no connection here is published also then.
 */
async function relayRtcSignalingAttempt(attempt: RtcSignalingRelayAttempt, scope: StateScope): Promise<void> {
    const { relay } = attempt;
    const expiresAtMs = relay.entry.audit.expiryTs.epochMilliseconds;
    if (expiresAtMs <= attempt.dispatchedAtMs) {
        attempt.operation = 'expired-before-dispatch';
        return;
    }
    const betweenRoomMembers = await readRtcSignalBetweenRoomMembers(relay);
    attempt.roomReadQueryCount = readRelayQueryDetails(relay.queryTiming)?.queryCount;
    if (!betweenRoomMembers) {
        return;
    }
    const socket = relay.context.server.connections.get(relay.recipientSessionId);
    const delivery = relay.decideDelivery(socket);
    if (delivery === 'refuse') {
        return;
    }
    if (delivery === 'write' && socket !== undefined) {
        attempt.sent = writeRtcSignalHereOnce(relay, socket, { scope, expiresAtMs });
        if (attempt.sent.sentCount > 0) {
            attempt.operation = 'local-send';
            return;
        }
    }
    if (!relay.publication) {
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
    socket: ConnectionContext,
    { scope, expiresAtMs }: { readonly scope: StateScope; readonly expiresAtMs: number; }
): RtcSignalingRelayAttempt['sent'] {
    const writtenKey = toWrittenSocketKey(relay.message, socket);
    if (relay.writtenSockets.isKnown(writtenKey)) {
        return { recipientCount: 1, sentCount: 1 };
    }
    const sent = sendRtcSignalHere(relay, scope, expiresAtMs);
    if (sent.sentCount > 0) {
        relay.writtenSockets.note(writtenKey);
    }
    return sent;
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
    const { relay, sent, operation, dispatchedAtMs, publicationStartedAtMs, roomReadQueryCount } = attempt;
    const end = relay.nowEpochMs();
    const socketEnd = publicationStartedAtMs ?? end;
    recordRallarTiming({
        sink: relay.timing,
        event: {
            component: 'rtc-signaling-relay',
            operation,
            sessionId: relay.recipientSessionId,
            traceId: relay.message.id.traceId,
            details: {
                ...readRelayQueryDetails(relay.queryTiming),
                ...(roomReadQueryCount === undefined ? {} : { roomReadQueryCount }),
                msgId: relay.message.id.msgId,
                senderId: relay.message.id.senderId,
                recipientCount: sent.recipientCount,
                sentCount: sent.sentCount,
                ...(operation === 'expired-before-dispatch'
                    ? {}
                    : { socketSendMs: Math.max(0, socketEnd - dispatchedAtMs) }),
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
