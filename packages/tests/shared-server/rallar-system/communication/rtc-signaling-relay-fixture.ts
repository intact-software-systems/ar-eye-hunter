import { installLiveWsNoticeSubscriber } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice-subscriber.ts';
import type { LiveWsNotice, LiveWsNoticeTransport } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { SimulatedWebSocket } from '../../../shared/native-websocket-fixture.ts';
import type { ServerIngressFixture } from '../../../shared/services/ws-queue-box-server-ingress-fixture.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';

export const RTC_SIGNALING_NOTICE_CHANNEL = 'ws-channel';

export interface LiveWsNoticeBus extends LiveWsNoticeTransport {
    readonly published: LiveWsNotice[];
}

/** Every subscriber receives every notice, its own publisher's included, as PostgreSQL LISTEN does. */
export function createLiveWsNoticeBus(): LiveWsNoticeBus {
    const subscribers: ((notice: LiveWsNotice) => Promise<void> | void)[] = [];
    const published: LiveWsNotice[] = [];
    return {
        published,
        publish: async (notice) => {
            published.push(notice);
            for (const subscriber of subscribers) {
                await subscriber(notice);
            }
        },
        subscribe: async (_channel, onNotice) => {
            subscribers.push(onNotice);
        }
    };
}

export async function installLiveWsNoticeBusSubscriber(
    fixture: ServerIngressFixture,
    bus: LiveWsNoticeBus,
    publisherId: string
): Promise<void> {
    await installLiveWsNoticeSubscriber({
        transport: bus,
        channel: RTC_SIGNALING_NOTICE_CHANNEL,
        publisherId,
        nowMs: Date.now,
        inboundStores: [fixture.admissionStore],
        resolveBroadRecipientSessionIds: () => [],
        filterEligibleRecipientSessionIds: (ids) => ids,
        sendToTargetsWithResult: ({ message, recipientSessionIds, notice }) => {
            fixture.service.sendToTargetsWithResult({
                message,
                sentPositions: null,
                expiresAtMs: notice.expiresAtMs,
                recipientSessionIds,
                inboundScope: notice.scope,
                recipientScope: notice.scope,
                requireAuthenticatedRecipient: true
            });
        }
    });
}

export async function connectRtcSignalingReceiver(
    fixture: ServerIngressFixture,
    sessionId = 'receiver'
): Promise<SimulatedWebSocket> {
    const receiver = new SimulatedWebSocket(`ws://${sessionId}`);
    await receiver.open();
    attachTestWebSocket(fixture.server, new ConnectionContext({ id: sessionId, socket: receiver }));
    return receiver;
}

export function createRtcSignalingMessage(
    offerId: string,
    { sdp = 'sdp', toId = 'receiver', traceId = `trace-${offerId}` } = {}
): ALMessage {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: newALEventRoute(AppTopics.rtcSignaling, toId, 'offer'),
            toPeerId: toId,
            typeId: AppTopics.rtcSignaling,
            resource: {
                channel: 'RtcSignal',
                type: 'Signal',
                fromId: 'sender',
                toId,
                sessionId: 'sender',
                token: 'fixture-ticket',
                signalType: 'Offer',
                offerId,
                connectionGeneration: 1,
                payload: { description: { type: 'offer', sdp }, candidate: null }
            },
            options: { traceId, ttlMs: 30000 }
        }
    );
}
