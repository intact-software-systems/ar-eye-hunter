import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { readableAcceptedOverlayCache } from '@shared/repository/overlays-repository.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { readOverlayForGroup } from '@shared/services/webrtc-group-overlay-reading.ts';

import { EdgeTrialLinkControl } from '../closed-link/edge-trial-link-control.ts';
import { EdgeTrialLinkObserver } from '../closed-link/edge-trial-link-observer.ts';
import { EdgeTrialProbe } from '../closed-link/edge-trial-probe.ts';
import {
    EDGE_TRIAL_DATA_TYPE_ID,
    EDGE_TRIAL_GLOBAL,
    EDGE_TRIAL_TTL_MS,
    type EdgeTrialArrivalWay,
    type EdgeTrialCacheCounts,
    type EdgeTrialFullChannel,
    type EdgeTrialLinkObservation,
    type EdgeTrialPage,
    type EdgeTrialPageInput,
    type EdgeTrialPayload,
    type EdgeTrialReceiptRecord,
    type EdgeTrialResendRecord,
    type EdgeTrialSendRecord,
    type EdgeTrialSettlement
} from '../edge-trial-contract.ts';
import { EdgeReliableRoomChannel } from './edge-reliable-room-channel.ts';
import { observeFullChannels } from './observe-full-channels.ts';
import { observeOutboundSettlements } from './observe-outbound-settlements.ts';
import { observePageCost } from './observe-page-cost.ts';
import { observePeerConnections } from './observe-peer-connections.ts';
import { replaceChannelLimit } from './replace-channel-limit.ts';
import { TodaySendEnds } from './today-send-ends.ts';

/** Longer than a message can stay open, so a stream is never forgotten while its sender still resends. */
const FORGET_STREAM_AFTER_MS = 60_000;
const CACHE_POLICY = { maxAgeMs: 10_000, maxBytes: 3_000_000, maxFramesPerAnswer: 64 };
const MAX_OPEN_MESSAGES = 1_000;
const ROOM_SCOPE = { applicationId: 'edge-trial', workspaceId: 'default' };

interface LinkFaults {
    readonly control: EdgeTrialLinkControl;
    readonly probe: EdgeTrialProbe;
}

type SendTrialMessage = (payload: EdgeTrialPayload, record: EdgeTrialSendRecord) => void;

const peerConnections = observePeerConnections();
const cost = observePageCost();
const settlements = observeOutboundSettlements();
const todaySendEnds = new TodaySendEnds();
const sends: EdgeTrialSendRecord[] = [];
const receipts: EdgeTrialReceiptRecord[] = [];
const refusals: Record<string, number> = {};
const errors: string[] = [];
const cacheCounts: EdgeTrialCacheCounts = {
    gapRequests: 0,
    newNeighbourRequests: 0,
    misses: { 'nothing-missing': 0, 'not-held': 0, 'held-for-others': 0 },
    lentFrames: 0,
    doubleRepairs: 0,
    peakBytes: 0
};
const resends: EdgeTrialResendRecord[] = [];
let longestLedgerDelayMs = 0;
let sendTrialMessage: SendTrialMessage | undefined;
let sending: ReturnType<typeof setTimeout> | undefined;
let sessionId = '';
let pageName = '';
let roomId = '';
let linkObserver: EdgeTrialLinkObserver | undefined;
let linkFaults: LinkFaults | undefined;
let fullChannels: readonly EdgeTrialFullChannel[] = [];

function deliver({ key }: EdgeTrialPayload, way: EdgeTrialArrivalWay): void {
    receipts.push({ key, atMs: Date.now(), way });
}

function reportFailure(error: Error): void {
    errors.push(`${error.name}: ${error.message}`);
}

/** Counts a frame the carrier did not send. A receipt that ran out is an end of the message, which its state tells. */
function observeFrame(handle: RallarMessageHandle): void {
    const count = () => {
        const { state, evidence } = handle.lifecycle();
        if ((state === 'rejected' || state === 'failed') && evidence.failure?.kind !== 'receipt-exhausted') {
            const reason = JSON.stringify(evidence.failure ?? state).slice(0, 160);
            refusals[reason] = (refusals[reason] ?? 0) + 1;
        }
    };
    void handle.wait({ timeoutMs: EDGE_TRIAL_TTL_MS }).then(count, (error) => reportFailure(toError(error)));
}

function createTodaySend(roomId: string, strategy: 'rtc' | 'rtc-with-ws-fallback'): SendTrialMessage {
    const channel = rallar.messages.room<EdgeTrialPayload>({
        typeId: EDGE_TRIAL_DATA_TYPE_ID,
        topicId: 'room.edge.data',
        purpose: 'notification',
        access: 'members',
        roomId
    });
    channel.onRtc((payload) => deliver(payload, 'rtc'));
    channel.onWs((payload) => deliver(payload, 'ws'));
    return (payload, record) => {
        void channel.send(payload, {
            strategy,
            ack: 'receiver',
            ttlMs: EDGE_TRIAL_TTL_MS,
            recipientPeerIds: record.audience
        })
            .then((handle) => {
                observeFrame(handle);
                todaySendEnds.follow(record, handle);
            }, (error) => reportFailure(toError(error)));
    };
}

function createSend(input: EdgeTrialPageInput): SendTrialMessage {
    switch (input.arm) {
        case 'today':
            return createTodaySend(input.roomId, 'rtc');
        case 'today-fallback':
            return createTodaySend(input.roomId, 'rtc-with-ws-fallback');
        case 'ends-only':
        case 'ends-and-cache':
            return createEdgeSend(input);
    }
}

function createEdgeSend(input: EdgeTrialPageInput): SendTrialMessage {
    const recordByPosition = new Map<number, EdgeTrialSendRecord>();
    const lends = input.arm === 'ends-and-cache';
    const context = rallar.advanced.middleware();
    const channel = new EdgeReliableRoomChannel<EdgeTrialPayload>(
        {
            messages: rallar.messages,
            queueEngine: context.middleware.qboxEngine,
            nowMs: () => context.serverTime.readWorkEpochMs(),
            selfSessionId: sessionId,
            roomId: input.roomId,
            deliver,
            reportEnd: ({ position, state, missing }) => {
                const record = recordByPosition.get(position);
                if (record !== undefined) {
                    record.state = state;
                    record.endedAtMs = Date.now();
                    record.missing = missing;
                }
            },
            reportResend: ({ payload: { key }, owed }) => resends.push({ key, atMs: Date.now(), owed: [...owed] }),
            reportWorkDelay: (delayMs) => longestLedgerDelayMs = Math.max(longestLedgerDelayMs, delayMs),
            observeFrame,
            reportFailure,
            cache: lends
                ? {
                    policy: CACHE_POLICY,
                    readNeighbourIds: () => rallar.rtc.activePeerIds(),
                    counts: cacheCounts,
                    forgetShare: input.cacheForgetShare,
                    exchangeTtlMs: input.ackTimeoutMs
                }
                : undefined
        },
        {
            sender: {
                ackTimeoutMs: input.ackTimeoutMs,
                maxResends: input.maxResends,
                maxOpenMessages: MAX_OPEN_MESSAGES
            },
            receiver: {
                ackDelayMs: input.ackDelayMs,
                forgetAfterMs: FORGET_STREAM_AFTER_MS,
                gapWaitMs: lends ? input.gapWaitMs : undefined
            },
            confirmationTtlMs: input.confirmationTtlMs
        }
    );
    channel.start();
    if (lends) {
        watchNewNeighbours((neighbourId) => channel.askNewNeighbour(neighbourId));
    }
    return (payload, record) => {
        const position = channel.send({ payload, audience: record.audience, ttlMs: EDGE_TRIAL_TTL_MS });
        if (position === undefined) {
            record.state = 'refused';
        }
        else {
            recordByPosition.set(position, record);
        }
    };
}

function watchNewNeighbours(onNewNeighbour: (neighbourId: string) => void): void {
    let known = new Set(rallar.rtc.activePeerIds());
    rallar.rtc.onStatus(({ activePeerIds }) => {
        activePeerIds.filter((peerId) => !known.has(peerId)).forEach(onNewNeighbour);
        known = new Set(activePeerIds);
    });
}

function readOtherSessionIds(): readonly string[] {
    const sessions = rallar.rooms.current()?.activeSessions ?? [];
    return sessions.map((session) => session.sessionId).filter((id) => id !== sessionId);
}

function sendOne(filler: string): void {
    const key = `${pageName}-${sends.length + 1}`;
    const record: EdgeTrialSendRecord = {
        key,
        atMs: Date.now(),
        audience: readOtherSessionIds(),
        state: 'open',
        endedAtMs: undefined,
        missing: [],
        msgId: undefined,
        handedOver: undefined
    };
    sends.push(record);
    if (record.audience.length > 0) {
        sendTrialMessage!({ key, sentAtMs: record.atMs, filler }, record);
    }
}

function readLayout(): OverlayInfo | undefined {
    return readOverlayForGroup(readableAcceptedOverlayCache(), { ...ROOM_SCOPE, groupId: roomId });
}

function startLinkObserver(): EdgeTrialLinkObserver {
    const connections = rallar.advanced.middleware().middleware.webRtcConnectionService;
    const observer = new EdgeTrialLinkObserver({ connections, selfSessionId: sessionId, readLayout });
    observer.start();
    return observer;
}

function startLinkFaults(): LinkFaults {
    const control = new EdgeTrialLinkControl(rallar.advanced.middleware().middleware.webRtcConnectionService);
    const probe = new EdgeTrialProbe({ messages: rallar.messages, roomId, reportFailure });
    control.start();
    probe.startReceiving();
    return { control, probe };
}

function readLinkObservation(): EdgeTrialLinkObservation | undefined {
    const probed = linkFaults?.probe.readRecord() ?? { probeSends: [], probeReceipts: [] };
    return linkObserver && { ...linkObserver.readObservation(), ...probed };
}

/** A page passes on only what a frame brought it, so its own sends and those frames name every trial message it knows. */
function readTrialSettlements(): readonly EdgeTrialSettlement[] {
    const arrived = peerConnections.readRecord().framesArrived.map(({ frameId }) => frameId);
    const known = new Set<string | undefined>([...arrived, ...sends.map(({ msgId }) => msgId)]);
    return settlements.filter(({ msgId }) => known.has(msgId));
}

const page: EdgeTrialPage = {
    enter: async (input) => {
        pageName = input.pageName;
        roomId = input.roomId;
        cost.lossShare = input.lossShare;
        peerConnections.startSampling(input.apiBaseUrl);
        rallar.configure({ apiBaseUrl: input.apiBaseUrl });
        rallar.setDefaults(ROOM_SCOPE);
        await rallar.auth.registerAndLogin({
            username: input.pageName,
            password: 'edge-trial-secret',
            displayName: input.pageName
        });
        await rallar.connect();
        sessionId = rallar.session()!.sessionId;
        if (input.createsRoom) {
            await rallar.rooms.create({
                groupId: input.roomId,
                displayName: input.roomId,
                joinMode: 'open',
                maxMembers: 200
            });
        }
        // The listeners stand before the join, so no message to this page finds none.
        sendTrialMessage = createSend(input);
        linkFaults = input.closesLinks ? startLinkFaults() : undefined;
        fullChannels = observeFullChannels(input.fullChannelRetryMs);
        if (input.channelLimitBytes !== undefined) {
            replaceChannelLimit(input.channelLimitBytes);
        }
        linkObserver = input.observesLinks ? startLinkObserver() : undefined;
        if (!input.createsRoom) {
            await rallar.rooms.join(input.roomId);
        }
        return sessionId;
    },
    readActiveSessionCount: () => rallar.rooms.current()?.activeSessions.length ?? 0,
    startSending: ({ delayMs, intervalMs, payloadBytes, messagesAtOnce }) => {
        const filler = 'x'.repeat(payloadBytes);
        const sendAll = () => {
            for (let message = 0; message < messagesAtOnce; message += 1) {
                sendOne(filler);
            }
        };
        sending = setTimeout(() => {
            sendAll();
            sending = setInterval(sendAll, intervalMs);
        }, delayMs);
    },
    stopSending: () => {
        clearTimeout(sending);
        clearInterval(sending);
    },
    readLayout: () => readLayout()?.nextHopsBySessionId ?? {},
    readLinkPorts: async (peerId) => await linkFaults!.control.readPorts(peerId),
    holdLink: (peerId) => linkFaults!.control.hold(peerId),
    disconnectLink: (peerId) => linkFaults!.control.disconnect(peerId),
    releaseLink: async (peerId) => await linkFaults!.control.release(peerId),
    startProbe: (input) => linkFaults!.probe.startSending(input),
    stopProbe: () => linkFaults!.probe.stopSending(),
    readRecord: () => {
        todaySendEnds.readOpenHandles();
        return {
            linkObservation: readLinkObservation(),
            sessionId,
            sends,
            receipts,
            ...cost,
            ...peerConnections.readRecord(),
            settlements: readTrialSettlements(),
            fullChannels,
            cache: cacheCounts,
            refusals,
            resends,
            longestLedgerDelayMs,
            errors
        };
    }
};

Reflect.set(globalThis, EDGE_TRIAL_GLOBAL, page);
