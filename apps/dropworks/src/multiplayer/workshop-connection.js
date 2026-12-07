import { activationFromCheckpoint, workshopCheckpoint } from './workshop-checkpoint.js';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { WorkshopInput } from './workshop-input.js';
import { WorkshopSuccession } from './workshop-succession.js';
import { applyDrawingEvent, validDrawingInk } from '../drawing/drawing-model.ts';
import { WorkshopTransport, protocol } from './workshop-transport.js';
import { WorkshopDrawing } from './workshop-drawing.js';
import { WorkshopRound } from './workshop-round.js';

export class WorkshopConnection {
    constructor(admission, board, initialStrokes, notify) {
        Object.assign(this, admission);
        this.notify = notify;
        this.transport = new WorkshopTransport(this.session, this.own);
        this.lastPreview = new Map();
        this.members = new Set();
        this.incompatiblePeers = new Set();
        this.joins = new Map();
        this.sequence = Math.floor((performance.timeOrigin + performance.now()) * 1000);
        this.frameNumber = 0;
        this.commands = new Map();
        this.input = new WorkshopInput(strokeId => this.reserveStroke(strokeId),
            (strokeId, ink) => this.settleStroke(strokeId, ink), () => this.render(), (...args) => notify.problem(...args));
        this.serial = Promise.resolve();
        this.isHost = false;
        this.initialBoard = board;
        this.initialSeed = initialStrokes.map(stroke => ({ ...stroke, owner: this.principalId, strokeId: crypto.randomUUID() }));
        this.round = new WorkshopRound(board, this.own);
    }

    appoint(director) {
        if (this.director && director.epoch <= this.director.epoch) return;
        this.director = director;
        this.isHost = director.principalId === this.principalId && director.sessionId === this.own;
        this.pause();
        this.control = null;
        this.state = null;
        this.confirmedJoin = null;
        this.joins.clear();
        this.lastPreview.clear();
        this.motion = null;
        this.frameNumber = 0;
        this.finishing = null;
        this.pendingResult = null;
        this.round = new WorkshopRound(this.initialBoard, this.own);
        this.notify.authority?.(this.isHost);
        if (this.started && !this.recovering && this.rallar.ws.status().isOpen) this.reconnect();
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
        this.succession = new WorkshopSuccession(this.rallar.rooms, this.session,
            { principalId: this.principalId, sessionId: this.own }, deadline => this.rallar.compareDeadline(deadline),
            director => this.appoint(director));
        const offDirector = this.succession.watch(signal);
        const off = this.transport.listen((packet, sender) => this.receive(packet, sender));
        const offRoster = this.rallar.rooms.onChange(() => {
            if (this.isHost && this.control && this.connected) this.enqueue(() => this.reconcileRoster());
        });
        const offLifecycle = this.rallar.ws.onLifecycle(event => {
            if (event.kind === 'disconnected' && event.reason?.startsWith('server-clock-ended:')) this.needsRoomConnection = true;
        }, { emitCurrent: false });
        const offWs = this.rallar.ws.onStatus(({ isOpen }) => {
            if (!isOpen) this.pause();
            else if (!this.connected && this.started && !this.restoringSeat && !this.needsRoomConnection) this.reconnect();
        });
        const timer = setInterval(() => {
            if (this.needsRoomConnection) {
                if (navigator.onLine && !this.restoringSeat) this.restoreSeat();
                return;
            }
            if (!this.rallar.ws.status().isOpen) return;
            if (!this.connected) { this.reconnect(); return; }
            if (!this.isHost) {
                if (!this.lastHost || performance.now() - this.lastHost > 6500) {
                    this.pause();
                    return;
                }
                this.hello();
                this.flush();
            } else {
                if (this.pendingResult) this.commitResult();
                this.enqueue(() => this.reconcileRoster());
            }
        }, 1500);
        signal.addEventListener('abort', () => {
            offDirector(); off(); offRoster(); offWs(); offLifecycle(); clearInterval(timer);
            this.pause();
            this.drawing?.close();
            void this.rallar.disconnect().catch(() => {});
        }, { once: true });
        this.started = true;
        await this.reconnect();
    }

    async restoreSeat() {
        // Clock expiry retires the entire SDK connection. Re-enter with the same guest seat.
        this.restoringSeat = true;
        try {
            await this.rallar.connect({ signal: this.signal });
            await this.rallar.rooms.join(this.session.roomRef, { presenceOnly: true, signal: this.signal });
            await this.reconnect();
            this.needsRoomConnection = false;
        } catch (error) {
            if (!this.signal.aborted) this.notify.problem(error.message);
        } finally {
            this.restoringSeat = false;
        }
    }

    pause() {
        this.connected = false;
        this.lastHost = 0;
        this.members.clear();
        this.input.reset();
        for (const request of this.commands.values()) request.reject(new Error('Drawing interrupted'));
        this.commands.clear();
        this.notify.waiting();
    }

    reconnect() {
        if (this.recovering) return this.recovering;
        this.recovering = this.enqueue(async () => {
            this.join = ++this.sequence;
            await this.session.refresh({ signal: this.signal });
            await this.succession.refresh(this.signal);
            const director = this.director;
            if (!director) return;
            if (this.isHost) {
                const state = this.round.state;
                const metadata = this.session.snapshot().group.metadata;
                let bound = metadata.roomDocumentGeneration;
                let checkpoint = metadata.roomDocumentCheckpoint;
                if (!bound) {
                    checkpoint = workshopCheckpoint(this.initialBoard, this.initialSeed);
                    bound = await this.bind(0, checkpoint);
                }
                await this.openDrawing(bound);
                if (!this.drawing.state.sequence) await this.edit(activationFromCheckpoint(checkpoint));
                if (director !== this.director) return;
                this.round.restore(this.drawing.state);
                state.revision = this.join;
                this.motion = this.drawing.state.motion;
                this.members.add(this.own);
                if (state.mode === 'drawing' && this.drawing.lastDirectorEpoch !== director.epoch) {
                    for (const { strokeId } of this.drawing.state.reservations) await this.edit({ kind: 'release', strokeId });
                } else if (state.mode === 'drawing') {
                    for (const seat of this.session.snapshot().activeSessions) {
                        if (!state.ready.includes(seat.sessionId)) await this.drawing.contributions.accept(this.drawing, seat);
                    }
                    state.ready = [];
                    for (const reservation of this.drawing.state.reservations) await this.recoverReservation(reservation);
                }
                if (director !== this.director) return;
                this.connected = true;
                await this.reconcileRoster();
                this.publish();
            } else {
                const generation = this.session.snapshot().group.metadata.roomDocumentGeneration;
                if (generation) await this.openDrawing(generation);
                if (director !== this.director) return;
                this.lastHost = performance.now();
                this.control = null;
                this.connected = true;
                this.hello();
            }
        }).finally(() => { this.recovering = null; });
        this.recovering.catch(() => {});
        return this.recovering;
    }

    bind(expectedGeneration, checkpoint) {
        return this.rallar.rooms.advanceDocumentGeneration(this.session.roomRef,
            { expectedGeneration, expectedDirectorEpoch: this.director.epoch, checkpoint }, { signal: this.signal });
    }

    async openDrawing(attempt) {
        if (this.drawingAttempt === attempt && this.drawing?.director.epoch === this.director.epoch) { await this.drawing.refresh(); return; }
        this.input.reset(true);
        await this.drawing?.close();
        this.drawing = null;
        this.drawingAttempt = 0;
        const drawing = await WorkshopDrawing.open({
            rallar: this.rallar, roomRef: this.session.roomRef, attempt, seat: { principalId: this.principalId, sessionId: this.own },
            director: this.director, signal: this.signal,
            onChange: () => { if (this.drawingAttempt === attempt && this.connected) this.render(); }
        });
        this.drawing = drawing;
        this.drawingAttempt = attempt;
    }

    edit(event) {
        if (!this.isHost || this.drawing.director.epoch !== this.director.epoch) throw new Error('The room director changed.');
        return this.drawing.edit({ ...event, attempt: this.drawingAttempt });
    }

    async contribute(event) {
        const board = this.drawing;
        const join = this.join;
        const receipt = await board.contributions.write({ ...event, directorEpoch: this.director.epoch, attempt: this.drawingAttempt });
        if (board !== this.drawing || join !== this.join || !this.connected) throw new Error('Drawing interrupted');
        await this.request('contribution', { receipt });
        const accepted = board.state.contributions.find(value => value.principalId === this.principalId);
        if (accepted?.updateId !== receipt.updateId) throw new Error('The host declined this drawing edit.');
    }

    async nextAttempt(transition) {
        const checkpoint = workshopCheckpoint(transition.board, transition.seed);
        const previous = this.drawingAttempt;
        const director = this.director;
        try {
            try {
                await this.bind(previous, checkpoint);
            } catch (error) {
                // The generation may have committed before its HTTP acknowledgement was lost.
                await this.session.refresh({ signal: this.signal });
                const metadata = this.session.snapshot().group.metadata;
                if (metadata.roomDocumentGeneration !== previous + 1 || !jsonEquals(metadata.roomDocumentCheckpoint, checkpoint)) throw error;
            }
            if (director !== this.director) return;
            await this.openDrawing(previous + 1);
            if (!this.drawing.state.sequence) await this.edit(activationFromCheckpoint(checkpoint));
        } catch (error) {
            this.pause();
            this.reconnect();
            throw error;
        }
        if (director !== this.director) return;
        Object.assign(this.round.state, { epoch: transition.epoch, board: transition.board, mode: 'drawing',
            ready: [], players: [this.own], seen: {}, frozenSequence: 0, result: '' });
        this.members = new Set([this.own]);
        this.frameNumber = 0;
        this.motion = null;
        this.pendingResult = null;
    }

    get hostId() {
        return this.director?.sessionId;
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
                if (!players.includes(reservation.sessionId)) await this.recoverReservation(reservation);
            }
        }
        const wasDrawing = this.round.state.mode === 'drawing';
        await this.freezeIfReady();
        if (changed || (wasDrawing && this.round.state.mode === 'running')) this.publish();
    }

    async recoverReservation(reservation) {
        // A finish may already be durable even though the phone lost its notification.
        await this.drawing.contributions.accept(this.drawing, reservation);
        if (this.drawing.state.reservations.some(value => value.strokeId === reservation.strokeId)) {
            await this.edit({ kind: 'release', strokeId: reservation.strokeId });
        }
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
        if (!this.director) return;
        packet = { ...packet, directorEpoch: this.director.epoch };
        if (packet.type === 'preview' || packet.type === 'motion') {
            void this.transport.sendLive(packet, this.state?.players ?? [], this.signal).catch(() => {});
        } else this.transport.sendControl(packet, recipientPeerIds);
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
        if (!this.director || packet.directorEpoch !== this.director.epoch) return;
        if (packet.type === 'incompatible' && packet.recipient === this.own && sender === this.hostId) {
            this.notify.incompatible(); return;
        }
        if (packet.liveRtc) this.transport.peersWithLiveReceiver.add(sender);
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
                if (!this.isHost || packet.directorEpoch !== this.director?.epoch) return;
                this.incompatiblePeers.delete(sender);
                if (packet.epoch === this.drawingAttempt && Number.isSafeInteger(packet.join)) {
                    const previous = this.joins.get(sender);
                    if (previous > packet.join) return;
                    if (previous !== packet.join) {
                        this.round.state.ready = this.round.state.ready.filter(id => id !== sender);
                        const seat = this.session.snapshot().activeSessions.find(value => value.sessionId === sender);
                        if (seat && this.round.state.mode === 'drawing' && !this.round.state.ready.includes(sender)) {
                            await this.drawing.contributions.accept(this.drawing, seat);
                        }
                        const open = this.drawing.state.reservations.find(r => r.sessionId === sender);
                        if (open) await this.recoverReservation(open);
                        this.joins.set(sender, packet.join);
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
                if (this.isHost && packet.directorEpoch === this.director?.epoch && this.joins.get(sender) === packet.command?.join) return this.accept(sender, packet.command);
            });
            return;
        }
        if (sender !== this.hostId || seat.principalId !== this.director.principalId) return;
        if (packet.type === 'state' || packet.type === 'pulse') this.enqueue(() => this.applyPacket(packet));
        else if (packet.type === 'motion' && this.state?.mode === 'running' && packet.epoch === this.state.epoch &&
            packet.number > this.frameNumber) {
            this.lastHost = performance.now();
            this.frameNumber = packet.number;
            this.notify.motion(packet.motion);
        }
    }

    async applyPacket(packet) {
        if (!this.connected || packet.directorEpoch !== this.director?.epoch || !Number.isSafeInteger(packet.sequence) || packet.sequence < 1) return;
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
        const newAttempt = this.drawingAttempt !== next.epoch || this.drawing?.director.epoch !== packet.directorEpoch;
        if (newAttempt) {
            await this.openDrawing(next.epoch);
            this.frameNumber = 0;
        }
        if (packet.sequence > this.drawing.state.sequence) await this.drawing.refresh(packet.sequence);
        if (!this.connected || packet.directorEpoch !== this.director?.epoch || this.drawing.state.sequence < packet.sequence || this.drawing.state.attempt !== next.epoch ||
            (next.mode !== 'drawing' && (!this.drawing.state.frozen || this.drawing.state.frozenSequence !== next.frozenSequence))) return;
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
        if (command.kind === 'reserve' && state.mode === 'drawing' && !state.ready.includes(sender)) {
            const drawing = this.drawing.state;
            const reservation = { kind: 'reserve', attempt: drawing.attempt, strokeId: command.strokeId,
                principalId: seat.principalId, sessionId: sender };
            // New IDs come from crypto.randomUUID on the drawing device. Bounded
            // attribution leaves room for all sixteen full strokes in a retry.
            const freshId = typeof command.strokeId === 'string' &&
                /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(command.strokeId);
            if (freshId && applyDrawingEvent(drawing, reservation, seat)) await this.edit(reservation);
        } else if (command.kind === 'contribution' && state.mode === 'drawing' && !state.ready.includes(sender) && command.receipt) {
            await this.drawing.contributions.accept(this.drawing, seat, command.receipt);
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
        state.seen[sender] = command.seq;
        this.publish();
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

    async reserveStroke(strokeId) {
        if (this.state?.mode !== 'drawing') throw new Error('Drawing interrupted');
        await this.request('reserve', { strokeId });
        if (!this.drawing.state.reservations.some(value => value.strokeId === strokeId)) {
            throw new Error('Board full or reservation unavailable');
        }
    }

    async settleStroke(strokeId, ink) {
        const drawing = this.drawing;
        const join = this.join;
        try {
            if (ink) await this.contribute({ kind: 'finish', strokeId, ...ink });
        } finally {
            if (this.connected && drawing === this.drawing && join === this.join &&
                drawing.state.reservations.some(value => value.strokeId === strokeId)) {
                await this.request('release', { strokeId });
            }
        }
    }

    async act(kind, fields = {}) {
        if (!this.state) return;
        await this.input.act(kind, async () => {
            if (kind === 'undo') {
                const latest = this.drawing.state.strokes.findLast(s => s.owner === this.principalId);
                if (latest) await this.contribute({ kind, strokeId: latest.strokeId });
            } else if (kind === 'ready') {
                await this.request(kind, { ready: !this.control.ready.includes(this.own) });
            } else await this.request(kind, fields);
        });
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

    publish() {
        if (!this.isHost) return;
        this.control = this.round.state;
        this.control.revision++;
        this.render();
        if (this.connected) this.broadcast();
    }

    advance(motion, result) {
        if (!this.connected || !this.isHost || this.round.state.mode !== 'running' || this.finishing) return;
        this.motion = motion;
        this.frameNumber++;
        if (!result) {
            this.send({ type: 'motion', epoch: this.round.state.epoch, number: this.frameNumber, motion });
            return;
        }
        this.pendingResult = { result, motion };
        this.commitResult();
    }

    commitResult() {
        if (!this.pendingResult || this.finishing || !this.connected || !this.isHost) return;
        const director = this.director;
        const drawing = this.drawing;
        const { result, motion } = this.pendingResult;
        this.finishing = this.enqueue(async () => {
            if (!this.connected || director !== this.director || drawing !== this.drawing) return;
            await drawing.refresh();
            if (director !== this.director || drawing !== this.drawing) return;
            if (!drawing.state.result) await this.edit({ kind: 'result', result, motion, frozenSequence: drawing.state.frozenSequence });
            if (director !== this.director || drawing !== this.drawing) return;
            this.motion = drawing.state.motion;
            this.round.state.mode = 'finished';
            this.round.state.result = drawing.state.result;
            this.pendingResult = null;
            this.publish();
        });
        this.finishing.catch(() => {}).finally(() => { if (director === this.director) this.finishing = null; });
    }
}
