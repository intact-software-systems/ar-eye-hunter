import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    EDGE_TRIAL_ACK_TIMEOUT_MS,
    EDGE_TRIAL_DATA_TYPE_ID,
    EDGE_TRIAL_GLOBAL,
    EDGE_TRIAL_MAX_RESENDS,
    EDGE_TRIAL_TTL_MS,
    type EdgeTrialCacheCounts,
    type EdgeTrialPage,
    type EdgeTrialPageInput,
    type EdgeTrialPayload,
    type EdgeTrialReceiptRecord,
    type EdgeTrialSendRecord
} from '../edge-trial-contract.ts';
import { EdgeReliableRoomChannel } from './edge-reliable-room-channel.ts';
import { observePageCost } from './observe-page-cost.ts';
import { TodaySendEnds } from './today-send-ends.ts';

/** Longer than a message can stay open, so a stream is never forgotten while its sender still resends. */
const FORGET_STREAM_AFTER_MS = 60_000;
/** Longer than the spread of arrivals over a few hops, well short of the sender's first resend. */
const CACHE_GAP_WAIT_MS = 300;
const CACHE_POLICY = { maxAgeMs: 10_000, maxBytes: 3_000_000, maxFramesPerAnswer: 64 };
const MAX_OPEN_MESSAGES = 1_000;
const ROOM_SCOPE = { applicationId: 'edge-trial', workspaceId: 'default' };

type SendTrialMessage = (payload: EdgeTrialPayload, record: EdgeTrialSendRecord) => void;

const cost = observePageCost();
const todaySendEnds = new TodaySendEnds();
const sends: EdgeTrialSendRecord[] = [];
const receipts: EdgeTrialReceiptRecord[] = [];
const refusals: Record<string, number> = {};
const errors: string[] = [];
const cacheCounts: EdgeTrialCacheCounts = { requests: 0, misses: 0, lentFrames: 0, doubleRepairs: 0, peakBytes: 0 };
let resends = 0;
let longestLedgerDelayMs = 0;
let sendTrialMessage: SendTrialMessage | undefined;
let sending: ReturnType<typeof setTimeout> | undefined;
let sessionId = '';
let pageName = '';

function deliver(payload: EdgeTrialPayload): void {
    receipts.push({ key: payload.key, atMs: Date.now() });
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
    channel.onRtc(deliver);
    channel.onWs(deliver);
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
        default:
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
            reportResend: () => resends += 1,
            reportWorkDelay: (delayMs) => longestLedgerDelayMs = Math.max(longestLedgerDelayMs, delayMs),
            observeFrame,
            reportFailure,
            cache: lends
                ? {
                    policy: CACHE_POLICY,
                    readNeighbourIds: () => rallar.rtc.activePeerIds(),
                    counts: cacheCounts,
                    forgetShare: input.cacheForgetShare
                }
                : undefined
        },
        {
            sender: {
                ackTimeoutMs: EDGE_TRIAL_ACK_TIMEOUT_MS,
                maxResends: EDGE_TRIAL_MAX_RESENDS,
                maxOpenMessages: MAX_OPEN_MESSAGES
            },
            receiver: {
                ackDelayMs: input.ackDelayMs,
                forgetAfterMs: FORGET_STREAM_AFTER_MS,
                gapWaitMs: lends ? CACHE_GAP_WAIT_MS : undefined
            }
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
        missing: []
    };
    sends.push(record);
    if (record.audience.length > 0) {
        sendTrialMessage!({ key, sentAtMs: record.atMs, filler }, record);
    }
}

const page: EdgeTrialPage = {
    enter: async (input) => {
        pageName = input.pageName;
        cost.lossShare = input.lossShare;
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
        if (!input.createsRoom) {
            await rallar.rooms.join(input.roomId);
        }
        return sessionId;
    },
    readActiveSessionCount: () => rallar.rooms.current()?.activeSessions.length ?? 0,
    startSending: ({ delayMs, intervalMs, payloadBytes }) => {
        const filler = 'x'.repeat(payloadBytes);
        sending = setTimeout(() => {
            sendOne(filler);
            sending = setInterval(() => sendOne(filler), intervalMs);
        }, delayMs);
    },
    stopSending: () => {
        clearTimeout(sending);
        clearInterval(sending);
    },
    readRecord: () => {
        todaySendEnds.readOpenHandles();
        return {
            sessionId,
            sends,
            receipts,
            ...cost,
            cache: cacheCounts,
            refusals,
            resends,
            longestLedgerDelayMs,
            errors
        };
    }
};

Reflect.set(globalThis, EDGE_TRIAL_GLOBAL, page);
