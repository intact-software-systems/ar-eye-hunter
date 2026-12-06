import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { isAcceptedRealtimeSendResult } from '@shared-web/browser/realtime/browser-realtime-send-runtime.ts';
import { validStroke, WorkshopRound } from './workshop-round.js';

const liveDelivery = { ttlMs: 1000, ack: 'none', reliability: 'best-effort' };

export class WorkshopConnection {
    constructor(admission, board, initialStrokes, notify) {
        Object.assign(this, admission);
        this.notify = notify;
        this.channel = this.session.message('dropworks');
        this.live = this.session.realtime({ laneId: 'realtime', waitForReady: false, openTimeoutMs: 0 });
        this.peersWithLiveReceiver = new Set();
        this.lastPreview = new Map();
        this.previewNumber = Math.floor((performance.timeOrigin + performance.now()) * 1000);
        this.queue = [];
        this.sequence = 0;
        this.frameNumber = 0;
        this.cacheKey = 'dropworks.round.' + this.session.roomRef.groupId;
        if (this.isHost) {
            this.round = new WorkshopRound(board, this.own);
            const cached = JSON.parse(localStorage.getItem(this.cacheKey));
            if (cached) {
                this.round.state = cached.state;
                this.motion = cached.motion;
                if (this.round.state.mode === 'running') {
                    this.round.state.mode = 'drawing';
                    this.round.state.epoch++;
                    this.round.state.ready = [];
                    this.round.state.revision++;
                }
            } else {
                this.round.state.strokes = initialStrokes.map(stroke => ({ ...stroke, owner: this.own }));
            }
        }
    }

    start(signal) {
        this.signal = signal;
        const off = this.channel.onWs((packet, message) => {
            const target = message.raw.targets;
            if (target?.scope !== 'room' || !target.groupRef || !isSameGroupRef(target.groupRef, this.session.roomRef)) return;
            this.receive(packet, message.senderId);
        });
        const offLive = this.live.on(({ data, peerId }) => {
            if (!data?.roomRef || !isSameGroupRef(data.roomRef, this.session.roomRef)) return;
            if (data.type === 'preview' || data.type === 'motion') this.receive(data, peerId);
        });
        const updateRoster = () => {
            const room = this.session.snapshot();
            if (!room) return;
            const seats = room.activeSessions;
            this.hostId = seats.find(seat => seat.principalId === room.group.ownerPrincipalId)?.sessionId;
            if (this.isHost && this.round.roster(seats.map(seat => seat.sessionId).sort())) this.publish();
        };
        const offRoster = this.rallar.rooms.onChange(updateRoster);
        updateRoster();
        if (this.isHost) this.publish();
        else this.send({ type: 'hello', revision: this.state?.revision ?? -1 });
        const timer = setInterval(() => {
            if (!this.isHost) {
                this.send({ type: 'hello', revision: this.state?.revision ?? -1 });
                this.flush();
                if (!this.lastHost || performance.now() - this.lastHost > 6500) this.notify.waiting();
            }
        }, 1800);
        signal.addEventListener('abort', () => {
            off();
            offLive();
            offRoster();
            clearInterval(timer);
            void this.rallar.disconnect().catch(() => {});
        }, { once: true });
    }

    send(packet) {
        if (packet.type === 'preview' || packet.type === 'motion') {
            const frame = { ...packet, roomRef: this.session.roomRef };
            if (frame.type === 'preview') frame.number = ++this.previewNumber;
            void this.sendLive(frame).catch(() => {});
            return;
        }
        const announcesLiveReceiver = packet.type === 'hello' || packet.type === 'pulse' || packet.type === 'state';
        const payload = announcesLiveReceiver ? { ...packet, liveRtc: true } : packet;
        void this.channel.sendWs(payload, packet.type === 'pulse' ? liveDelivery : {}).catch(() => {});
    }

    async sendLive(frame) {
        const recipients = this.state?.players.filter(peer => peer !== this.own) ?? [];
        if (!recipients.length || this.signal.aborted) return;
        const expiresAt = performance.now() + liveDelivery.ttlMs;
        let missing = recipients;
        if (recipients.some(peer => this.peersWithLiveReceiver.has(peer))) {
            try {
                const delivery = await this.live.send(frame, {
                    key: JSON.stringify([frame.roomRef, this.own, frame.epoch, frame.type]),
                    maxAgeMs: 250,
                    signal: this.signal
                });
                const accepted = delivery.results.filter(isAcceptedRealtimeSendResult).map(item => item.peerId);
                missing = recipients.filter(peer => !accepted.includes(peer) || !this.peersWithLiveReceiver.has(peer));
            } catch {
                // A failed RTC admission leaves all intended recipients on WebSocket.
            }
        }
        const ttlMs = Math.ceil(expiresAt - performance.now());
        if (missing.length && ttlMs > 0 && !this.signal.aborted && this.state.epoch === frame.epoch) {
            await this.channel.sendWs(frame, { ...liveDelivery, ttlMs, recipientPeerIds: missing });
        }
    }

    receive(packet, sender) {
        if (!packet || sender === this.own) return;
        if (packet.type === 'hello' || (sender === this.hostId && ['state', 'pulse'].includes(packet.type))) {
            if (this.session.snapshot()?.activeSessions.some(seat => seat.sessionId === sender)) {
                if (packet.liveRtc === true) this.peersWithLiveReceiver.add(sender);
                else this.peersWithLiveReceiver.delete(sender);
            }
        }
        if (packet.type === 'preview') {
            if (this.state?.mode === 'drawing' && this.state.epoch === packet.epoch &&
                this.state.players.includes(sender) && (packet.stroke === null || validStroke(packet.stroke))) {
                if (packet.number !== undefined) {
                    if (!Number.isSafeInteger(packet.number) || packet.number <= (this.lastPreview.get(sender) ?? 0)) return;
                    this.lastPreview.set(sender, packet.number);
                }
                this.notify.preview(sender, packet.stroke);
            }
            return;
        }
        if (this.isHost) {
            if (!this.round.state.players.includes(sender)) return;
            if (packet.type === 'hello') {
                if (packet.revision === this.state.revision) this.send({ type: 'pulse', revision: this.state.revision });
                else this.broadcast();
            }
            if (packet.type === 'action') {
                if (this.round.accept(sender, packet.command)) this.publish();
                else this.broadcast();
            }
            return;
        }
        if (!this.hostId || sender !== this.hostId) return;
        if (packet.type === 'pulse' && packet.revision === this.state?.revision) {
            this.lastHost = performance.now();
            this.notify.state(this.state, false);
            return;
        }
        if (packet.type === 'state' && (!this.state || packet.state.revision >= this.state.revision)) {
            const changed = this.state?.revision !== packet.state.revision;
            if (this.state?.epoch !== packet.state.epoch) this.frameNumber = 0;
            this.lastHost = performance.now();
            this.state = packet.state;
            this.queue = this.queue.filter(command => command.epoch === this.state.epoch && command.seq > (this.state.seen[this.own] ?? 0));
            this.notify.state(this.state, changed);
            if (packet.motion && this.state.mode !== 'drawing' && packet.frameNumber >= this.frameNumber) {
                this.frameNumber = packet.frameNumber;
                this.notify.motion(packet.motion);
            }
            this.flush();
        } else if (packet.type === 'motion' && this.state?.mode === 'running' &&
            packet.epoch === this.state.epoch && packet.number > this.frameNumber) {
            this.lastHost = performance.now();
            this.frameNumber = packet.number;
            this.notify.motion(packet.motion);
        }
    }

    act(kind, fields = {}) {
        if (!this.state) return;
        this.sequence = Math.max(this.sequence, this.state.seen[this.own] ?? 0) + 1;
        const command = { kind, ...fields, seq: this.sequence, epoch: this.state.epoch };
        if (this.isHost) {
            if (this.round.accept(this.own, command)) this.publish();
        } else {
            this.queue.push(command);
            if (this.queue.length === 1) this.flush();
        }
    }

    flush() {
        if (this.queue.length) this.send({ type: 'action', command: this.queue[0] });
    }

    broadcast() {
        this.send({ type: 'state', state: this.round.state, motion: this.motion, frameNumber: this.frameNumber });
    }

    publish() {
        this.state = this.round.state;
        if (this.state.mode === 'drawing') this.motion = null;
        try {
            localStorage.setItem(this.cacheKey, JSON.stringify({ state: this.state, motion: this.motion }));
        } catch {
            // A full device cache must not interrupt the active room.
        }
        this.notify.state(this.state, true);
        this.broadcast();
    }

    advance(motion, result) {
        this.motion = motion;
        this.frameNumber++;
        if (result) {
            this.state.mode = 'finished';
            this.state.result = result;
            this.state.revision++;
            this.publish();
        } else {
            this.send({ type: 'motion', epoch: this.state.epoch, number: this.frameNumber, motion });
        }
    }
}
