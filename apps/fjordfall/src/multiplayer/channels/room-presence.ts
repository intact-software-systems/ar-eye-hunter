import { isRoomReachable } from '../connect-room.ts';
import type { RoomSession } from '../room-session.ts';
import type {
    Signal
} from './room-protocol.ts';

export class RoomPresence {
    private readonly room: RoomSession;
    constructor(room: RoomSession) {
        this.room = room;
    }
    readonly present = new Map<string, number>();
    readonly firstRound = Promise.withResolvers<void>();
    lastPulse = 0;
    lastBeat = 0;
    private syncing = false;
    pendingPulse?: Extract<Signal, { kind: 'pulse'; }> & { readonly arrivedAt: number; };
    admitGuest(sender: string) {
        const admission = this.room.access.admit(sender, !!this.room.play);
        if (admission === undefined) {
            return;
        }
        if (!admission) {
            void this.room.link.send({ kind: 'refused' }, sender).catch(() => this.room.pause());
            return;
        }
        const fresh = !this.present.has(sender);
        this.present.set(sender, performance.now());
        if (fresh) {
            this.room.refreshControls();
        }
    }

    receivePulse(sender: string, data: Extract<Signal, { kind: 'pulse'; }>) {
        if (
            this.room.host || sender !== this.room.identity.director ||
            data.revision < (this.room.document.head?.revision ?? 0)
        ) {
            return;
        }
        this.lastPulse = performance.now();
        this.pendingPulse = { ...data, arrivedAt: this.lastPulse };
        if (!this.room.document.head || data.revision > this.room.head.revision) {
            void this.room.document.confirm(data.revision, data.digest, data.restoredAt).catch(() => this.room.pause());
        }
        if (!this.room.document.head) {
            return;
        }
        if (data.revision > this.room.head.revision) {
            void this.catchUp(data.revision);
            return;
        }
        this.applyRound();
    }
    applyRound() {
        const data = this.pendingPulse;
        if (data?.revision !== this.room.head.revision) {
            return;
        }
        if (this.room.offline && !isRoomReachable(this.room.identity.roomRef)) {
            return;
        }
        this.pendingPulse = undefined;
        this.room.resume(data.round, data.playing);
        if (data.round > this.room.round) {
            this.room.transition(data.round, data.playing);
        }
        if (data.round === this.room.round && !this.room.play) {
            this.room.pointers.pulse(data.stamp ?? 0, data.arrivedAt);
            this.room.leases.pulse(data.stamp ?? 0, data.leases ?? []);
            this.room.edits.reviewing(data.reviews ?? []);
        }
        if (this.room.access.paused !== !!data.paused) {
            this.room.access.paused = !!data.paused;
            this.room.play?.pause(this.room.access.paused);
            this.room.refreshControls();
        }
        this.firstRound.resolve();
    }
    private async catchUp(revision: number) {
        if (this.syncing) {
            return;
        }
        this.syncing = true;
        try {
            await this.room.document.sync(revision);
            this.applyRound();
        }
        catch {
            this.room.pause();
        }
        finally {
            this.syncing = false;
        }
    }
    /** A heartbeat that the server takes proves that the host is back in the room. Alone there, it sends none. */
    private async returnHost() {
        if (!isRoomReachable(this.room.identity.roomRef)) {
            return;
        }
        try {
            await this.sendPulse();
        }
        catch {
            return;
        }
        if (!isRoomReachable(this.room.identity.roomRef) || !this.room.returning) {
            return;
        }
        // The host heard nobody while it was away, so that silence says nothing about its guests.
        for (const id of this.present.keys()) {
            this.present.set(id, performance.now());
        }
        this.room.resume(this.room.round, !!this.room.play);
    }

    private sendPulse() {
        const reviews = this.room.reviews.pending.map((submission) => submission.proposal.id);
        return this.room.link.send({
            kind: 'pulse',
            stamp: Math.floor(performance.now()),
            leases: this.room.leases.snapshot(),
            ...(reviews.length ? { reviews } : {}),
            digest: this.room.document.digest,
            ...(this.room.document.lastRestore ? { restoredAt: this.room.document.lastRestore } : {}),
            revision: this.room.head.revision,
            round: this.room.round,
            paused: this.room.access.paused,
            playing: !!this.room.play
        });
    }

    beat() {
        if (this.room.host && this.room.returning) {
            void this.returnHost();
        }
        if (this.room.closed || this.room.offline) {
            return;
        }
        const now = performance.now();
        const silence = now - this.lastPulse;
        // A long first render can queue the timer ahead of already arrived socket events.
        // Allow one delayed play beat to drain them, bounded even on a throttled tab.
        const stalled = this.room.play && now - this.lastBeat > 1500 && this.lastBeat - this.lastPulse <= 6000 &&
            silence <= 12000;
        this.lastBeat = now;
        if (this.room.host && this.room.document.failed) {
            return this.room.lose();
        }
        if (!this.room.host && (this.room.document.failed || silence > 6000 && !stalled)) {
            return this.room.pause();
        }
        this.room.edits.expire(now);
        this.room.signals.expire(now);
        if (!this.room.host) {
            void this.room.link.send({ kind: 'presence' }, this.room.identity.director).catch(() => this.room.pause());
        }
        for (const [id, time] of this.present) {
            if (now - time > 15000) {
                this.room.access.remove(id);
                this.present.delete(id);
                this.room.refreshControls();
            }
        }
        this.room.leases.beat();
        if (this.room.host) {
            this.room.reviews.prune();
            this.room.pointers.prune();
            void this.sendPulse().catch(() => this.room.pause());
        }
    }
}
