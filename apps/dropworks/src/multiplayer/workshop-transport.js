import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { isAcceptedRealtimeSendResult } from '@shared-web/browser/realtime/browser-realtime-send-runtime.ts';

export const protocol = 5;
const liveDelivery = { ttlMs: 1000, ack: 'none', reliability: 'best-effort' };

export class WorkshopTransport {
    constructor(session, own) {
        this.session = session;
        this.own = own;
        this.channel = session.message('dropworks');
        this.live = session.realtime({ laneId: 'realtime', waitForReady: false, openTimeoutMs: 0 });
        this.peersWithLiveReceiver = new Set();
        this.previewNumber = Math.floor((performance.timeOrigin + performance.now()) * 1000);
    }

    listen(receive) {
        const off = this.channel.onWs((packet, message) => {
            const target = message.raw.targets;
            if (target?.scope === 'room' && target.groupRef && isSameGroupRef(target.groupRef, this.session.roomRef)) {
                receive(packet, message.senderId);
            }
        });
        const offLive = this.live.on(({ data, peerId }) => {
            if (data?.roomRef && isSameGroupRef(data.roomRef, this.session.roomRef) &&
                (data.type === 'preview' || data.type === 'motion')) receive(data, peerId);
        });
        return () => { off(); offLive(); };
    }

    sendControl(packet, recipientPeerIds) {
        const delivery = packet.type === 'pulse' ? liveDelivery : {};
        void this.channel.sendWs({ ...packet, protocol, liveRtc: true },
            recipientPeerIds ? { ...delivery, recipientPeerIds } : delivery).catch(() => {});
    }

    async sendLive(packet, players, signal) {
        const frame = { ...packet, protocol, roomRef: this.session.roomRef };
        if (frame.type === 'preview') frame.number = ++this.previewNumber;
        const recipients = players.filter(peer => peer !== this.own);
        if (!recipients.length || signal.aborted) return;
        const expiresAt = performance.now() + liveDelivery.ttlMs;
        let missing = recipients;
        if (recipients.some(peer => this.peersWithLiveReceiver.has(peer))) {
            try {
                const delivery = await this.live.send(frame, {
                    key: JSON.stringify([frame.roomRef, this.own, frame.directorEpoch, frame.epoch, frame.type]),
                    maxAgeMs: 250,
                    signal
                });
                const accepted = delivery.results.filter(isAcceptedRealtimeSendResult).map(item => item.peerId);
                missing = recipients.filter(peer => !accepted.includes(peer) || !this.peersWithLiveReceiver.has(peer));
            } catch {
                // A failed RTC admission leaves all intended recipients on WebSocket.
            }
        }
        const ttlMs = Math.ceil(expiresAt - performance.now());
        if (missing.length && ttlMs > 0 && !signal.aborted) {
            await this.channel.sendWs(frame, { ...liveDelivery, ttlMs, recipientPeerIds: missing });
        }
    }
}
