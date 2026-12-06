import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { applyDrawingEvent, validDrawingInk } from '@shared/crdt/dropworks-drawing.ts';
import { isAcceptedRealtimeSendResult } from '@shared-web/browser/realtime/browser-realtime-send-runtime.ts';
import { WorkshopDrawing } from './workshop-drawing.js';
import { WorkshopRound } from './workshop-round.js';

const protocol = 2;
const liveDelivery = { ttlMs: 1000, ack: 'none', reliability: 'best-effort' };

export class WorkshopConnection {
    constructor(admission, board, initialStrokes, notify) {
        Object.assign(this, admission);
        this.notify = notify;
        this.channel = this.session.message('dropworks');
        this.live = this.session.realtime({ laneId: 'realtime', waitForReady: false, openTimeoutMs: 0 });
        this.peersWithLiveReceiver = new Set();
        this.lastPreview = new Map();
        this.members = new Set();
        this.incompatiblePeers = new Set();
        this.joins = new Map();
        this.previewNumber = Math.floor((performance.timeOrigin + performance.now()) * 1000);
        this.sequence = this.previewNumber;
        this.frameNumber = 0;
        this.commands = new Map();
        this.localStrokes = new Set();
        this.serial = Promise.resolve();
        this.cacheKey = 'dropworks.v2.' + this.session.roomRef.groupId;
        if (this.isHost) {
            this.round = new WorkshopRound(board, this.own);
            const cached = JSON.parse(localStorage.getItem(this.cacheKey));
            if (cached) {
                this.round.state = cached.state;
                this.motion = cached.motion;
                this.frameNumber = cached.frameNumber ?? 0;
                this.transition = cached.transition;
            }
            this.initialSeed = initialStrokes.map(stroke => ({ ...stroke, owner: this.principalId, strokeId: crypto.randomUUID() }));
        }
    }

    enqueue(operation) {
        const result = this.serial.then(() => {
            this.signal.throwIfAborted();
            return operation();
        });
        this.serial = result.catch(error => {
            if (!this.signal.aborted) this.notify.problem(error.message);
        });
        return result;
    }

    async start(signal) {
        this.signal = signal;
        const off = this.channel.onWs((packet, message) => {
            const target = message.raw.targets;
            if (target?.scope === 'room' && target.groupRef && isSameGroupRef(target.groupRef, this.session.roomRef)) {
                this.receive(packet, message.senderId);
            }
        });
        const offLive = this.live.on(({ data, peerId }) => {
            if (data?.roomRef && isSameGroupRef(data.roomRef, this.session.roomRef) &&
                (data.type === 'preview' || data.type === 'motion')) this.receive(data, peerId);
        });
        const offRoster = this.rallar.rooms.onChange(() => {
            if (this.isHost && this.control && this.connected) this.enqueue(() => this.reconcileRoster());
        });
        const offWs = this.rallar.ws.onStatus(({ isOpen }) => {
            if (!isOpen) this.pause();
            else if (!this.connected && this.started) this.reconnect();
        });
        const timer = setInterval(() => {
            if (!this.rallar.ws.status().isOpen) return;
            if (!this.connected) { this.reconnect(); return; }
            if (!this.isHost) {
                if (this.lastHost && performance.now() - this.lastHost > 6500) {
                    this.pause();
                    return;
                }
                this.hello();
                this.flush();
            } else this.enqueue(() => this.reconcileRoster());
        }, 1500);
        signal.addEventListener('abort', () => {
            off(); offLive(); offRoster(); offWs(); clearInterval(timer);
            this.pause();
            this.drawing?.close();
            void this.rallar.disconnect().catch(() => {});
        }, { once: true });
        this.started = true;
        await this.reconnect();
    }

    pause() {
        this.connected = false;
        this.lastHost = 0;
        this.members.clear();
        this.discardStrokes();
        this.pending = null;
        for (const request of this.commands.values()) request.reject(new Error('Drawing interrupted'));
        this.commands.clear();
        this.notify.waiting();
    }

    reconnect() {
        if (this.recovering) return this.recovering;
        this.recovering = this.enqueue(async () => {
            this.join = ++this.sequence;
            await this.session.refresh({ signal: this.signal });
            if (this.isHost) {
                const state = this.round.state;
                const bound = this.session.snapshot().group.metadata.dropworksDrawingAttempt;
                const transition = this.transition;
                if (transition) await this.nextAttempt(transition);
                else {
                    if (!bound) await this.bind(state.epoch);
                    await this.openDrawing(bound || state.epoch);
                    state.epoch = bound || state.epoch;
                    if (!this.drawing.state.sequence) await this.edit({ kind: 'activate', seed: this.initialSeed });
                    if (this.drawing.state.frozen && state.mode !== 'finished') {
                        if (this.control && state.mode === 'drawing') this.round.freeze(this.drawing.state);
                        else if (!this.control) {
                            await this.nextAttempt({ epoch: state.epoch + 1, board: state.board,
                                seed: this.drawing.state.abandoned ? [] : this.drawing.state.strokes });
                        }
                    }
                }
                this.members.add(this.own);
                if (state.mode === 'drawing') {
                    state.ready = [];
                    for (const reservation of this.drawing.state.reservations) await this.edit({ kind: 'release', strokeId: reservation.strokeId });
                }
                this.connected = true;
                await this.reconcileRoster();
                this.publish();
            } else {
                if (this.drawing && this.drawingAttempt === this.session.snapshot().group.metadata.dropworksDrawingAttempt) await this.drawing.refresh();
                this.control = null;
                this.connected = true;
                this.hello();
            }
        }).finally(() => { this.recovering = null; });
        this.recovering.catch(() => {});
        return this.recovering;
    }

    bind(attempt) {
        return this.rallar.rooms.updateMetadata(this.session.roomRef, { dropworksDrawingAttempt: attempt }, { signal: this.signal });
    }

    async openDrawing(attempt) {
        if (this.drawingAttempt === attempt) { await this.drawing.refresh(); return; }
        this.discardStrokes();
        await this.drawing?.close();
        this.drawing = null;
        this.drawingAttempt = 0;
        const drawing = await WorkshopDrawing.open({
            rallar: this.rallar, roomRef: this.session.roomRef, attempt, signal: this.signal,
            onChange: () => { if (this.drawingAttempt === attempt && this.connected) this.render(); }
        });
        this.drawing = drawing;
        this.drawingAttempt = attempt;
    }

    edit(event) {
        return this.drawing.edit({ ...event, attempt: this.drawingAttempt });
    }

    async nextAttempt(transition) {
        this.transition = transition;
        this.save();
        const bound = this.session.snapshot().group.metadata.dropworksDrawingAttempt;
        if (bound !== transition.epoch) {
            await this.openDrawing(bound);
            if (!this.drawing.state.frozen) {
                await this.edit({ kind: 'abandon', expectedSequence: this.drawing.state.sequence });
            }
            await this.bind(transition.epoch);
        }
        await this.openDrawing(transition.epoch);
        if (!this.drawing.state.sequence) await this.edit({ kind: 'activate', seed: transition.seed });
        Object.assign(this.round.state, { epoch: transition.epoch, board: transition.board, mode: 'drawing',
            ready: [], players: [this.own], seen: {}, frozenSequence: 0, result: '' });
        this.members = new Set([this.own]);
        this.frameNumber = 0;
        this.motion = null;
        this.transition = null;
        this.save();
    }

    get hostId() {
        const room = this.session.snapshot();
        return room?.activeSessions.find(seat => seat.principalId === room.group.ownerPrincipalId)?.sessionId;
    }

    async reconcileRoster() {
        const seats = this.session.snapshot()?.activeSessions ?? [];
        const active = seats.map(s => s.sessionId);
        for (const id of this.members) if (!active.includes(id)) this.members.delete(id);
        for (const id of this.incompatiblePeers) {
            if (!active.includes(id)) { this.incompatiblePeers.delete(id); this.render(false); }
        }
        if (active.includes(this.own)) this.members.add(this.own);
        const players = [...this.members].sort();
        const previous = this.round.state.players;
        const changed = JSON.stringify(previous) !== JSON.stringify(players);
        this.round.roster(players);
        if (this.round.state.mode === 'drawing') {
            for (const reservation of this.drawing.state.reservations) {
                if (!players.includes(reservation.sessionId)) await this.edit({ kind: 'release', strokeId: reservation.strokeId });
            }
        }
        const wasDrawing = this.round.state.mode === 'drawing';
        await this.freezeIfReady();
        if (changed || (wasDrawing && this.round.state.mode === 'running')) this.publish();
    }

    async freezeIfReady() {
        if (!this.connected || !this.rallar.ws.status().isOpen || !this.round.canFreeze(this.drawing.state)) return;
        try {
            await this.edit({ kind: 'freeze', expectedSequence: this.drawing.state.sequence });
        } catch (error) {
            await this.drawing.refresh();
            if (!this.drawing.state.frozen) throw error;
        }
        this.round.freeze(this.drawing.state);
    }

    send(packet, recipientPeerIds) {
        if (packet.type === 'preview' || packet.type === 'motion') {
            const frame = { ...packet, protocol, roomRef: this.session.roomRef };
            if (frame.type === 'preview') frame.number = ++this.previewNumber;
            void this.sendLive(frame).catch(() => {});
        } else {
            const delivery = packet.type === 'pulse' ? liveDelivery : {};
            void this.channel.sendWs({ ...packet, protocol, liveRtc: true },
                recipientPeerIds ? { ...delivery, recipientPeerIds } : delivery).catch(() => {});
        }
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

    hello() {
        this.send({ type: 'hello', join: this.join, epoch: this.drawing?.state.attempt ?? 0, revision: this.control?.revision ?? -1,
            sequence: this.drawing?.state.sequence ?? 0 });
    }

    receive(packet, sender) {
        if (!packet || sender === this.own || !this.connected) return;
        const seat = this.session.snapshot()?.activeSessions.find(s => s.sessionId === sender);
        if (!seat) return;
        if (packet.protocol !== protocol) {
            if (!this.isHost && sender === this.hostId) this.notify.incompatible();
            else if (this.isHost && packet.type === 'hello') {
                this.send({ type: 'incompatible', recipient: sender }, [sender]);
                this.incompatiblePeers.add(sender);
                this.members.delete(sender);
                this.joins.delete(sender);
                this.render(false);
            }
            return;
        }
        if (packet.type === 'incompatible' && packet.recipient === this.own && sender === this.hostId) {
            this.notify.incompatible(); return;
        }
        if (packet.liveRtc) this.peersWithLiveReceiver.add(sender);
        if (packet.type === 'preview') {
            if (this.state?.mode === 'drawing' && this.state.epoch === packet.epoch && this.state.players.includes(sender) &&
                (packet.stroke === null || validDrawingInk(packet.stroke)) && Number.isSafeInteger(packet.number) &&
                packet.number > (this.lastPreview.get(sender) ?? 0)) {
                this.lastPreview.set(sender, packet.number);
                this.notify.preview(sender, packet.stroke);
            }
            return;
        }
        if (this.isHost) {
            if (packet.type === 'hello') this.enqueue(async () => {
                this.incompatiblePeers.delete(sender);
                if (packet.epoch === this.drawingAttempt && Number.isSafeInteger(packet.join)) {
                    const previous = this.joins.get(sender);
                    if (previous > packet.join) return;
                    if (previous !== packet.join) {
                        this.joins.set(sender, packet.join);
                        this.round.state.ready = this.round.state.ready.filter(id => id !== sender);
                        const open = this.drawing.state.reservations.find(r => r.sessionId === sender);
                        if (open) await this.edit({ kind: 'release', strokeId: open.strokeId });
                        this.round.state.revision++;
                    }
                    this.members.add(sender);
                    if (Number.isSafeInteger(packet.sequence) && packet.sequence > this.drawing.state.sequence) {
                        await this.drawing.refresh(packet.sequence);
                    }
                    await this.reconcileRoster();
                }
                if (packet.revision !== this.round.state.revision) this.broadcast([sender]);
                else this.send({ type: 'pulse', epoch: this.drawingAttempt, revision: packet.revision, sequence: this.drawing.state.sequence }, [sender]);
            });
            if (packet.type === 'action') this.enqueue(() => {
                if (this.joins.get(sender) === packet.command?.join) return this.accept(sender, packet.command);
            });
            return;
        }
        if (sender !== this.hostId) return;
        if (packet.type === 'state' || packet.type === 'pulse') this.enqueue(() => this.applyPacket(packet));
        else if (packet.type === 'motion' && this.state?.mode === 'running' && packet.epoch === this.state.epoch &&
            packet.number > this.frameNumber) {
            this.lastHost = performance.now();
            this.frameNumber = packet.number;
            this.notify.motion(packet.motion);
        }
    }

    async applyPacket(packet) {
        if (!this.connected || !Number.isSafeInteger(packet.sequence) || packet.sequence < 1) return;
        if (packet.type === 'pulse') {
            if (this.control?.revision !== packet.revision || packet.epoch !== this.drawingAttempt) return;
            if (packet.sequence > this.drawing.state.sequence) await this.drawing.refresh(packet.sequence);
            if (this.connected && this.drawing.state.sequence >= packet.sequence) {
                this.lastHost = performance.now();
                this.render(false);
            }
            return;
        }
        const next = packet.state;
        if (!next || next.epoch < (this.control?.epoch ?? 0) || next.revision < (this.control?.revision ?? 0)) return;
        const newAttempt = this.drawingAttempt !== next.epoch;
        if (newAttempt) {
            await this.openDrawing(next.epoch);
            this.frameNumber = 0;
        }
        if (packet.sequence > this.drawing.state.sequence) await this.drawing.refresh(packet.sequence);
        if (!this.connected || this.drawing.state.sequence < packet.sequence || this.drawing.state.attempt !== next.epoch ||
            (next.mode !== 'drawing' && (!this.drawing.state.frozen || this.drawing.state.sequence !== next.frozenSequence))) return;
        this.lastHost = performance.now();
        this.control = next;
        this.confirmedJoin = packet.joins?.[this.own];
        this.settleCommands();
        this.render();
        if (packet.motion && this.state?.epoch === next.epoch && this.confirmedJoin === this.join &&
            next.mode !== 'drawing' && packet.frameNumber >= this.frameNumber) {
            this.frameNumber = packet.frameNumber;
            this.notify.motion(packet.motion);
        }
        if (newAttempt || this.confirmedJoin !== this.join) this.hello();
    }

    async accept(sender, command) {
        const state = this.round.state;
        if (!command || command.epoch !== state.epoch || !state.players.includes(sender) ||
            !Number.isSafeInteger(command.seq) || command.seq <= (state.seen[sender] ?? 0)) {
            this.broadcast(); return;
        }
        const seat = this.session.snapshot()?.activeSessions.find(s => s.sessionId === sender);
        if (!seat || !this.connected) return;
        if (command.sequence !== undefined) {
            if (!Number.isSafeInteger(command.sequence) || command.sequence < 1) return;
            if (command.sequence > this.drawing.state.sequence) await this.drawing.refresh(command.sequence);
            if (!this.connected || command.sequence > this.drawing.state.sequence) return;
        }
        try {
            if (command.kind === 'reserve' && state.mode === 'drawing' && !state.ready.includes(sender)) {
                const drawing = this.drawing.state;
                const reservation = { kind: 'reserve', attempt: drawing.attempt, strokeId: command.strokeId,
                    principalId: seat.principalId, sessionId: sender };
                if (applyDrawingEvent(drawing, reservation, seat, drawing.sequence + 1)) await this.edit(reservation);
            } else if (command.kind === 'release' && this.drawing.state.reservations.some(r =>
                r.strokeId === command.strokeId && r.sessionId === sender)) {
                await this.edit({ kind: 'release', strokeId: command.strokeId });
            } else if (command.kind === 'ready' && typeof command.ready === 'boolean') {
                this.round.vote(sender, command.ready, command.sequence, this.drawing.state);
                await this.freezeIfReady();
            } else {
                const transition = this.round.nextAttempt(sender, command, this.drawing.state);
                if (transition) await this.nextAttempt(transition);
            }
        } finally {
            state.seen[sender] = command.seq;
            this.publish();
        }
    }

    request(kind, fields) {
        if (!this.connected || !this.state?.players.includes(this.own) || this.drawing?.state.attempt !== this.state.epoch) {
            return Promise.reject(new Error('Waiting for host'));
        }
        const command = { kind, ...fields, sequence: this.drawing.state.sequence, seq: ++this.sequence, join: this.join, epoch: this.state.epoch };
        if (this.isHost) return this.enqueue(() => this.accept(this.own, command));
        const pending = new Promise((resolve, reject) => this.commands.set(command.seq, { command, resolve, reject }));
        if (this.commands.size === 1) this.flush();
        return pending;
    }

    settleCommands() {
        const first = this.commands.keys().next().value;
        for (const [seq, request] of this.commands) {
            if (request.command.epoch !== this.control.epoch) request.reject(new Error('Attempt changed'));
            else if (this.confirmedJoin === this.join && seq <= (this.control.seen[this.own] ?? 0)) request.resolve();
            else continue;
            this.commands.delete(seq);
        }
        if (first !== undefined && !this.commands.has(first)) this.flush();
    }

    flush() {
        const request = this.commands.values().next().value;
        if (request) this.send({ type: 'action', command: request.command });
    }

    discardStrokes() {
        for (const stroke of this.localStrokes) stroke.completion.resolve();
        this.localStrokes.clear();
        if (this.pending?.kind === 'stroke') this.pending = null;
    }

    beginStroke() {
        const previous = this.pending;
        if (previous && previous.kind !== 'stroke' && previous.kind !== 'undo') return;
        if (this.localStrokes.size >= 16) {
            this.notify.problem('16 shapes are already awaiting confirmation. Wait for one to finish.');
            return;
        }
        const attempt = this.drawingAttempt;
        const join = this.join;
        const strokeId = crypto.randomUUID();
        const completion = Promise.withResolvers();
        const stroke = { kind: 'stroke', strokeId, attempt, join, completion };
        this.localStrokes.add(stroke);
        const reserve = async () => {
            if (!this.localStrokes.has(stroke) || stroke.cancelled) return;
            if (!this.connected || this.join !== join || this.drawingAttempt !== attempt || this.state?.mode !== 'drawing') {
                throw new Error('Drawing interrupted');
            }
            await this.request('reserve', { strokeId });
            if (!this.drawing.state.reservations.some(r => r.strokeId === strokeId)) {
                throw new Error('Board full or reservation unavailable');
            }
        };
        // Capture the gesture now. One seat can hold one reservation, so its
        // next reservation follows server confirmation of its previous edit.
        stroke.granted = previous ? previous.completion.promise.then(reserve) : reserve();
        this.pending = stroke;
        stroke.granted.catch(error => {
            if (!this.localStrokes.delete(stroke)) return;
            if (this.pending === stroke) this.pending = null;
            completion.resolve();
            this.render();
            this.notify.problem(error.message, strokeId);
        });
        return stroke;
    }

    async endStroke(ink, stroke = this.pending) {
        if (!this.localStrokes.has(stroke)) return;
        stroke.cancelled = !ink;
        try {
            await stroke.granted;
            if (!this.localStrokes.has(stroke)) return;
            if (!this.connected || this.join !== stroke.join || this.drawingAttempt !== stroke.attempt) return;
            if (ink) await this.edit({ kind: 'finish', strokeId: stroke.strokeId, ...ink });
            else if (this.drawing.state.reservations.some(r => r.strokeId === stroke.strokeId)) {
                await this.request('release', { strokeId: stroke.strokeId });
            }
        } catch (error) {
            if (this.connected && this.join === stroke.join && this.drawingAttempt === stroke.attempt &&
                this.drawing.state.reservations.some(r => r.strokeId === stroke.strokeId)) {
                await this.request('release', { strokeId: stroke.strokeId }).catch(() => {});
            }
            if (this.localStrokes.has(stroke)) this.notify.problem(error.message, stroke.strokeId);
        } finally {
            this.localStrokes.delete(stroke);
            if (this.pending === stroke) this.pending = null;
            stroke.completion.resolve();
            this.render();
        }
    }

    async act(kind, fields = {}) {
        if (this.pending || !this.state) return;
        const action = { kind, completion: Promise.withResolvers() };
        this.pending = action;
        this.render();
        try {
            if (kind === 'undo') {
                const latest = this.drawing.state.strokes.findLast(s => s.owner === this.principalId);
                if (latest) await this.edit({ kind, strokeId: latest.strokeId });
            } else if (kind === 'ready') {
                await this.request(kind, { ready: !this.control.ready.includes(this.own) });
            } else await this.request(kind, fields);
        } catch (error) {
            this.notify.problem(error.message);
        } finally {
            if (this.pending === action) this.pending = null;
            action.completion.resolve();
            this.render();
        }
    }

    render(changed = true) {
        if (!this.connected || (!this.isHost && this.confirmedJoin !== this.join) || !this.control?.players.includes(this.own) ||
            this.control.epoch !== this.drawing?.state.attempt) return;
        this.state = { ...this.control, strokes: this.drawing.state.strokes };
        this.notify.state(this.state, changed);
    }

    broadcast(recipients = [...this.members].filter(peer => peer !== this.own)) {
        if (!recipients.length) return;
        const state = this.round.state;
        this.send({ type: 'state', state: { ...state, seen: { ...state.seen } }, joins: Object.fromEntries(this.joins), sequence: this.drawing.state.sequence,
            motion: this.motion, frameNumber: this.frameNumber }, recipients);
    }

    save() {
        try {
            localStorage.setItem(this.cacheKey, JSON.stringify({ state: this.round.state, motion: this.motion,
                frameNumber: this.frameNumber, transition: this.transition }));
        } catch {
            // Storage can be unavailable while the current room keeps running.
        }
    }

    publish() {
        this.control = this.round.state;
        this.control.revision++;
        this.save();
        this.render();
        if (this.connected) this.broadcast();
    }

    advance(motion, result) {
        if (this.round.state.mode !== 'running') return;
        this.motion = motion;
        this.frameNumber++;
        if (result) {
            this.round.state.mode = 'finished';
            this.round.state.result = result;
            this.publish();
        } else this.send({ type: 'motion', epoch: this.round.state.epoch, number: this.frameNumber, motion });
    }
}
