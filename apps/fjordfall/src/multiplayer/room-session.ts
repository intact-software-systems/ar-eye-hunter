import { rallar } from '@shared-web/browser/rallar.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import type { FjordWorld } from '../world/fjord-world.ts';
import { hasSoloDesign, soloDesignNotice } from '../world/solo-design.ts';
import {
    connectRoom,
    disconnectRoom,
    resolvePrincipal,
    type Login,
    type RoomIdentity
} from './connect-room.ts';
import { HostPermissions } from './host-permissions.ts';
import { RoomDocument, type Proposal } from './room-document.ts';
import { RoomEdits, type RoomChange } from './room-edits.ts';
import { RoomLeases } from './room-leases.ts';
import { RoomLink } from './room-link.ts';
import { RoomPlay } from './room-play.ts';
import { RoomPointers } from './room-pointers.ts';
import type {
    Command,
    Signal,
    Verdict
} from './room-protocol.ts';
import { RoomSignals } from './room-signals.ts';
import { ProposalInbox, splitTransfer } from './transfer.ts';
import { WorkshopReviews } from './workshop-reviews.ts';
import { packetLimit, RoomAdmissionError } from './world-packet.ts';

export class RoomSession {
    readonly access: HostPermissions;
    private readonly present = new Map<string, number>();
    readonly host: boolean;
    readonly code: string;
    readonly edits: RoomEdits;
    readonly pointers: RoomPointers;
    readonly signals: RoomSignals;
    readonly leases: RoomLeases;
    readonly reviews: WorkshopReviews;
    private readonly inbox = new ProposalInbox();
    private readonly seen = new Set<string>();
    private readonly identity: RoomIdentity;
    private readonly document: RoomDocument;
    private readonly link: RoomLink;
    private readonly stops: (() => void)[] = [];
    round = 0;
    private readonly firstRound = Promise.withResolvers<void>();
    private lastPulse = 0;
    private lastBeat = 0;
    private closed = false;
    private syncing = false;
    private pendingPulse?: Extract<Signal, { kind: 'pulse'; }>;
    private changed: (change: RoomChange) => void = () => {};

    play?: RoomPlay;
    offline = false;
    private constructor(
        identity: RoomIdentity,
        document: RoomDocument,
        login: Login
    ) {
        this.access = new HostPermissions(
            identity.director,
            login.capacity ?? 4,
            (session) => resolvePrincipal(identity.roomRef, session),
            login.roomId ? undefined : login.invitation
        );
        this.identity = identity;
        this.document = document;
        this.code = identity.roomRef.groupId;
        this.host = identity.own === identity.director;
        this.link = new RoomLink(identity, this);
        this.signals = new RoomSignals({
            identity,
            link: this.link,
            changed: () => this.refreshControls(),
            meetingPoint: (id) => this.play?.meetingPoint(id)
        });
        this.leases = this.createLeases();
        this.reviews = new WorkshopReviews(this.leases, document, () => this.refreshControls());
        this.pointers = new RoomPointers({
            identity,
            document,
            access: this.access,
            link: this.link,
            leases: this.leases,
            reviews: this.reviews,
            now: () => performance.now(),
            timers: createDefaultTimers(),
            round: () => this.round,
            available: () => !this.closed && !this.offline && !this.play
        });
        this.access.permissionsChanged = () => {
            this.leases.prune();
            this.pointers.permissionsChanged();
            this.refreshControls();
        };
        this.edits = new RoomEdits(
            () => this.head,
            (proposal) => this.submit(proposal),
            (change) => this.changed(change)
        );
    }

    private createLeases() {
        const { identity, document } = this;
        return new RoomLeases({
            identity,
            document,
            access: this.access,
            round: () => this.round,
            available: () => !this.closed && !this.offline && !this.play,
            changed: () => {
                this.reviews.prune();
                this.refreshControls();
            },
            live: (data) => void this.link.send(data).catch(() => this.pause()),
            command: async (request) => {
                if (this.host) {
                    const result = await this.command(identity.own, request);
                    if (!result || result.error) {
                        this.leases.refuse(request.id);
                    }
                }
                else if ((await this.link.command(request)).status !== 'sent') {
                    this.leases.refuse(request.id);
                }
            }
        });
    }

    static async open(login: Login, world: FjordWorld) {
        if (!login.roomId && hasSoloDesign(world)) {
            throw new RoomAdmissionError(soloDesignNotice);
        }
        let session: RoomSession | undefined;
        try {
            const identity = await connectRoom(login);
            const doc = await RoomDocument.open(
                identity.roomRef,
                identity.epoch,
                (entry, restored) => {
                    session?.pointers.prune();
                    session?.edits.receive(entry, restored);
                }
            );
            session = new RoomSession(identity, doc, login);
            await session.start(world);
            return session;
        }
        catch (error) {
            await (session ? session.close() : disconnectRoom()).catch(() => {});
            throw error;
        }
    }
    private async start(world: FjordWorld) {
        if (this.host) {
            const issue = await this.document.seed(world);
            if (issue) {
                throw new Error(issue);
            }
            this.firstRound.resolve();
        }
        else {
            await this.document.follow();
            this.applyRound();
            this.lastPulse = performance.now();
        }
        this.stops.push(rallar.ws.onStatus(({ isOpen }) => {
            if (!isOpen) {
                this.pause();
            }
        }));
        const timer = window.setInterval(() => this.beat(), 500);
        this.stops.push(() => clearInterval(timer));
        this.beat();
        await this.firstRound.promise;
        if (this.offline) {
            throw new Error('The room host is unavailable.');
        }
    }
    attach(changed: (change: RoomChange) => void) {
        this.changed = changed;
    }
    get head() {
        return this.document.head!;
    }
    get versions() {
        return this.host ? this.document.versions : [];
    }
    restoreVersion(revision: number, expected: number) {
        return this.document.restore(revision, expected, () => {
            if (!this.host || this.closed || this.offline) {
                return 'Only the connected owner can restore versions.';
            }
            if (this.play) {
                return 'End play before restoring a version.';
            }
            if (this.edits.saving || this.leases.list.length) {
                return 'Wait for pending edits and workshops to finish.';
            }
        });
    }
    private async submit(proposal: Proposal) {
        const intent = { kind: 'edit', round: this.round, proposal } as const;
        if (this.host) {
            const result = await this.command(this.identity.own, intent);
            if (result) {
                this.edits.verdict(result);
            }
        }
        else {
            if (proposal.data.length > packetLimit) {
                const { manifest, chunks } = await splitTransfer(proposal.data);
                for (const [index, data] of chunks.entries()) {
                    const result = await this.link.command({
                        kind: 'chunk',
                        round: intent.round,
                        part: { ...proposal, data, index, manifest }
                    });
                    if (result.status !== 'sent') {
                        throw new Error('Edit interrupted.');
                    }
                }
                return;
            }
            const result = await this.link.command(intent);
            if (result.status !== 'sent') {
                throw new Error('Edit not delivered.');
            }
        }
    }
    verdict(result: Verdict) {
        if (result.error) {
            this.leases.refuse(result.id);
        }
        this.edits.verdict(result);
    }
    async command(sender: string, command: Command): Promise<Verdict | undefined> {
        if (this.closed || this.offline || !this.host) {
            return;
        }
        if (command.kind === 'depart') {
            if (command.round === this.round) {
                this.access.depart(sender);
                this.leases.depart(sender);
                this.present.delete(sender);
                this.refreshControls();
                this.play?.command(sender, command);
            }
            return;
        }
        if (!this.access.admit(sender, !!this.play)) {
            if (command.kind === 'edit') {
                return { id: command.proposal.id, revision: this.head.revision, error: 'Room admission refused.' };
            }
            return;
        }
        if (command.kind === 'lease') {
            const granted = await this.leases.command(sender, command);
            return {
                id: command.id,
                revision: this.head.revision,
                error: granted ? '' : 'This creation is unavailable.'
            };
        }
        if (command.kind === 'chunk') {
            if (this.play || command.round !== this.round) {
                return;
            }
            if (!this.access.canEdit(sender)) {
                return { id: command.part.id, revision: this.head.revision, error: this.access.editRefusal(sender) };
            }
            const proposal = await this.inbox.add(sender, command.part);
            if (proposal) {
                return this.command(sender, { kind: 'edit', round: command.round, proposal });
            }
            return;
        }
        if (command.kind !== 'edit') {
            this.play?.command(sender, command);
            return;
        }
        return this.submitEdit(sender, command);
    }

    private async submitEdit(sender: string, command: Extract<Command, { kind: 'edit'; }>) {
        const key = sender + '/' + command.proposal.id;
        if (this.seen.has(key)) {
            return;
        }
        this.seen.add(key);
        if (this.seen.size > 1024) {
            this.seen.delete(this.seen.values().next().value!);
        }
        let refusal = '';
        const review = this.reviews.required && sender !== this.identity.own && !!command.proposal.lease;
        if (review) {
            const error = await this.reviews.request(sender, command.proposal);
            if (error) {
                return { id: command.proposal.id, revision: this.head.revision, error };
            }
        }
        const error = await this.document.propose(command.proposal, (world) => {
            if (
                !review && this.reviews.required && sender !== this.identity.own &&
                (command.proposal.lease || this.reviews.requiresApproval(world))
            ) {
                refusal = 'Use Edit creation to submit shape changes for owner review.';
                return false;
            }
            if (this.closed || this.offline || this.play || command.round !== this.round) {
                return false;
            }
            if (!this.access.allows(sender, this.head.world, world)) {
                refusal = this.access.editRefusal(sender);
                return false;
            }
            return this.leases.allows(sender, world, command.proposal);
        });
        if (!error && command.proposal.lease) {
            this.leases.accepted(sender, command.proposal.lease);
        }
        return { id: command.proposal.id, revision: this.head.revision, error: refusal || error || '' };
    }
    signal(sender: string, data: Signal) {
        if (this.closed || this.offline) {
            return;
        }
        if (data.kind === 'announcement') {
            if (!this.host && sender === this.identity.director && data.round === this.round) {
                this.signals.display(data);
            }
            return;
        }
        if (data.kind === 'quick') {
            if (
                this.host && data.round === this.round && (!this.play || data.cell === -1) &&
                this.access.admit(sender, !!this.play)
            ) {
                this.signals.relay(sender, data);
            }
            return;
        }
        if (data.kind === 'presence') {
            if (this.host) {
                this.admitGuest(sender);
            }
            return;
        }
        if (data.kind === 'refused') {
            if (sender === this.identity.director) {
                this.pause();
            }
            return;
        }
        if (data.kind === 'cursor' && !('cell' in data)) {
            return this.pointers.receive(sender, data);
        }
        if (this.host && !this.access.admit(sender, !!this.play)) {
            return;
        }
        if (data.kind === 'lease-live') {
            return this.leases.receive(sender, data);
        }
        if (data.kind === 'cursor') {
            return this.pointers.receive(sender, data);
        }
        if (data.kind !== 'pulse') {
            return this.play?.signal(sender, data);
        }
        this.receivePulse(sender, data);
    }

    private admitGuest(sender: string) {
        const admission = this.access.admit(sender, !!this.play);
        if (admission === undefined) {
            return;
        }
        if (!admission) {
            void this.link.send({ kind: 'refused' }, sender).catch(() => this.pause());
            return;
        }
        const fresh = !this.present.has(sender);
        this.present.set(sender, performance.now());
        if (fresh) {
            this.refreshControls();
        }
    }

    private receivePulse(sender: string, data: Extract<Signal, { kind: 'pulse'; }>) {
        if (this.host || sender !== this.identity.director || data.revision < (this.document.head?.revision ?? 0)) {
            return;
        }
        this.lastPulse = performance.now();
        this.pendingPulse = data;
        if (!this.document.head || data.revision > this.head.revision) {
            void this.document.confirm(data.revision, data.digest, data.restoredAt).catch(() => this.pause());
        }
        if (!this.document.head) {
            return;
        }
        if (data.revision > this.head.revision) {
            void this.catchUp(data.revision);
            return;
        }
        this.applyRound();
    }
    private applyRound() {
        const data = this.pendingPulse;
        if (data?.revision !== this.head.revision) {
            return;
        }
        this.pendingPulse = undefined;
        if (data.round > this.round) {
            this.transition(data.round, data.playing);
        }
        if (data.round === this.round && !this.play) {
            this.pointers.pulse(data.stamp ?? 0);
            this.leases.pulse(data.stamp ?? 0, data.leases ?? []);
            this.edits.reviewing(data.reviews ?? []);
        }
        if (this.access.paused !== !!data.paused) {
            this.access.paused = !!data.paused;
            this.play?.pause(this.access.paused);
            this.refreshControls();
        }
        this.firstRound.resolve();
    }
    private refreshControls() {
        this.pointers.prune();
        this.changed({});
    }
    pauseRound() {
        if (!this.host || !this.play) {
            return;
        }
        this.access.paused = !this.access.paused;
        this.play.pause(this.access.paused);
        this.refreshControls();
        this.beat();
    }
    private async catchUp(revision: number) {
        if (this.syncing) {
            return;
        }
        this.syncing = true;
        try {
            await this.document.sync(revision);
            this.applyRound();
        }
        catch {
            this.pause();
        }
        finally {
            this.syncing = false;
        }
    }
    setPlaying(playing: boolean) {
        if (!this.host) {
            return;
        }
        void this.document.onTurn(() => {
            if (this.closed || this.offline || this.edits.saving) {
                return;
            }
            this.transition(this.round + 1, playing);
            this.beat();
        });
    }
    private transition(round: number, playing: boolean) {
        this.leases.clear();
        this.signals.clear();
        this.reviews.prune();
        this.pointers.clear();
        this.inbox.clear();
        this.round = round;
        this.access.paused = false;
        this.play = playing
            ? new RoomPlay(this.head.world, this.identity, {
                round,
                link: this.link,
                capacity: this.access.capacity,
                access: this.access
            })
            : undefined;
        const interrupted = this.edits.saving;
        this.edits.clear();
        this.changed({
            playing,
            world: this.head.world,
            resetHistory: interrupted,
            notice: interrupted ? 'Round changed. Check the last edit when you return to Build.' : ''
        });
    }
    private beat() {
        if (this.closed || this.offline) {
            return;
        }
        const now = performance.now();
        const silence = now - this.lastPulse;
        // A long first render can queue the timer ahead of already arrived socket events.
        // Allow one delayed play beat to drain them, bounded even on a throttled tab.
        const stalled = this.play && now - this.lastBeat > 1500 && this.lastBeat - this.lastPulse <= 6000 &&
            silence <= 12000;
        this.lastBeat = now;
        if (this.document.failed || !this.host && silence > 6000 && !stalled) {
            return this.pause();
        }
        this.edits.expire(now);
        this.signals.expire(now);
        if (!this.host) {
            void this.link.send({ kind: 'presence' }, this.identity.director).catch(() => this.pause());
        }
        for (const [id, time] of this.present) {
            if (now - time > 15000) {
                this.access.remove(id);
                this.present.delete(id);
                this.refreshControls();
            }
        }
        this.leases.beat();
        if (this.host) {
            this.reviews.prune();
            this.pointers.prune();
            const reviews = this.reviews.pending.map((submission) => submission.proposal.id);
            void this.link.send({
                kind: 'pulse',
                stamp: Math.floor(now),
                leases: this.leases.snapshot(),
                ...(reviews.length ? { reviews } : {}),
                digest: this.document.digest,
                ...(this.document.lastRestore ? { restoredAt: this.document.lastRestore } : {}),
                revision: this.head.revision,
                round: this.round,
                paused: this.access.paused,
                playing: !!this.play
            }).catch(() => this.pause());
        }
    }
    private pause() {
        if (this.closed || this.offline) {
            return;
        }
        this.offline = true;
        this.pointers.close();
        this.leases.clear();
        this.signals.clear();
        this.reviews.prune();
        this.pendingPulse = undefined;
        this.firstRound.resolve();
        this.play = undefined;
        this.edits.clear();
        this.changed({
            playing: false,
            world: this.head.world,
            resetHistory: true,
            notice: 'Connection lost. Export a copy or leave and rejoin through Worlds.'
        });
    }
    async close() {
        this.closed = true;
        this.pointers.close();
        this.leases.clear();
        this.signals.clear();
        this.reviews.prune();
        this.pendingPulse = undefined;
        this.edits.clear();
        this.changed = () => {};
        for (const stop of this.stops) {
            stop();
        }
        if (!this.host) {
            await this.link.command({ kind: 'depart', round: this.round }).catch(() => {});
        }
        this.link.close();
        try {
            await this.document.close();
        }
        finally {
            await disconnectRoom();
        }
    }
}
