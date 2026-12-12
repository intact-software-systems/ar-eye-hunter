import { rallar } from '@shared-web/browser/rallar.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import { connectRoom, disconnectRoom, type Login, type RoomIdentity } from './connect-room.ts';
import { RoomDocument, type Proposal } from './room-document.ts';
import { RoomEdits, type RoomChange } from './room-edits.ts';
import { RoomLink } from './room-link.ts';
import { RoomPlay } from './room-play.ts';
import { RoomPointers } from './room-pointers.ts';
import type { Command, Signal, Verdict } from './room-protocol.ts';

export class RoomSession {
    readonly host: boolean;
    readonly code: string;
    readonly edits: RoomEdits;
    readonly pointers: RoomPointers;
    private readonly identity: RoomIdentity;
    private readonly document: RoomDocument;
    private readonly link: RoomLink;
    private readonly stops: (() => void)[] = [];
    round = 0;
    private readonly firstRound = Promise.withResolvers<void>();
    private lastPulse = 0;
    private closed = false;
    private syncing = false;
    private pendingPulse?: Extract<Signal, { kind: 'pulse'; }>;
    private changed: (change: RoomChange) => void = () => {};

    play?: RoomPlay;
    offline = false;
    private constructor(identity: RoomIdentity, document: RoomDocument) {
        this.identity = identity;
        this.document = document;
        this.code = identity.roomRef.groupId;
        this.host = identity.own === identity.director;
        this.link = new RoomLink(identity, this);
        this.pointers = new RoomPointers(this.link);
        this.edits = new RoomEdits(
            () => this.head,
            (proposal) => this.submit(proposal),
            (change) => this.changed(change)
        );
    }
    static async open(login: Login, world: FjordWorld) {
        let session: RoomSession | undefined;
        try {
            const identity = await connectRoom(login);
            const doc = await RoomDocument.open(
                identity.roomRef,
                identity.epoch,
                (entry) => session?.edits.receive(entry)
            );
            session = new RoomSession(identity, doc);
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
    private async submit(proposal: Proposal) {
        const intent = { kind: 'edit', round: this.round, proposal } as const;
        if (this.host) {
            const result = await this.command(this.identity.own, intent);
            if (result) {
                this.edits.verdict(result);
            }
        }
        else {
            const result = await this.link.command(intent);
            if (result.status !== 'sent') {
                throw new Error('Edit not delivered.');
            }
        }
    }
    verdict(result: Verdict) {
        this.edits.verdict(result);
    }
    async command(sender: string, command: Command): Promise<Verdict | undefined> {
        if (this.closed || !this.host) {
            return;
        }
        if (command.kind !== 'edit') {
            this.play?.command(sender, command);
            return;
        }
        const error = await this.document.propose(
            command.proposal,
            () => !this.offline && !this.play && command.round === this.round
        );
        return { id: command.proposal.id, revision: this.head.revision, error: error ?? '' };
    }
    signal(sender: string, data: Signal) {
        if (this.closed || this.offline) {
            return;
        }
        if (data.kind === 'cursor') {
            return this.pointers.receive(sender, data);
        }
        if (data.kind !== 'pulse') {
            return this.play?.signal(sender, data);
        }
        if (!this.document.head || data.revision < this.head.revision) {
            return;
        }
        this.lastPulse = performance.now();
        this.pendingPulse = data;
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
        this.firstRound.resolve();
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
        this.round = round;
        this.play = playing ? new RoomPlay(this.head.world, this.identity, { round, link: this.link }) : undefined;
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
        if (this.document.failed || !this.host && now - this.lastPulse > 6000) {
            return this.pause();
        }
        this.edits.expire(now);
        if (this.host) {
            void this.link.send({
                kind: 'pulse',
                revision: this.head.revision,
                round: this.round,
                playing: !!this.play
            }).catch(() => this.pause());
        }
    }
    private pause() {
        if (this.closed || this.offline) {
            return;
        }
        this.offline = true;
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
        this.pendingPulse = undefined;
        this.edits.clear();
        this.changed = () => {};
        for (const stop of this.stops) {
            stop();
        }
        if (!this.host && this.play) {
            void this.link.command({ kind: 'depart', round: this.round }).catch(() => {});
        }
        this.pointers.close();
        this.link.close();
        try {
            await this.document.close();
        }
        finally {
            await disconnectRoom();
        }
    }
}
