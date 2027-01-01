import { createDefaultTimers } from '@shared/resilience/timers.ts';

import type { FjordWorld } from '../world/fjord-world.ts';
import { changeRound } from './change-round.ts';
import { EditCommands } from './channels/edit-commands.ts';
import { receiveSignal } from './channels/receive-signal.ts';
import { RoomLink } from './channels/room-link.ts';
import { RoomPresence } from './channels/room-presence.ts';
import type {
    Command,
    Signal,
    Verdict
} from './channels/room-protocol.ts';
import { RoomSignals } from './channels/room-signals.ts';
import {
    connectRoom,
    disconnectRoom,
    resolvePrincipal,
    watchRoomConnection,
    type RoomEntry,
    type RoomIdentity
} from './connect-room.ts';
import { connectionNotice, type Interruption } from './connection-notice.ts';
import { HostPermissions } from './host-permissions.ts';
import { RoomPointers } from './pointers/room-pointers.ts';
import { resolveRestoreRefusal } from './publication/resolve-restore-refusal.ts';
import { RoomEdits, type RoomChange } from './publication/room-edits.ts';
import { submitProposal } from './publication/submit-proposal.ts';
import { RoomDocument } from './room-document.ts';
import { RoomPlay } from './room-play.ts';
import { RoomLeases } from './workshop/room-leases.ts';
import { WorkshopReviews } from './workshop/workshop-reviews.ts';

export class RoomSession {
    readonly access: HostPermissions;
    readonly presence: RoomPresence;
    private readonly commands: EditCommands;
    readonly host: boolean;
    readonly code: string;
    readonly edits: RoomEdits;
    readonly pointers: RoomPointers;
    readonly signals: RoomSignals;
    readonly leases: RoomLeases;
    readonly reviews: WorkshopReviews;

    readonly identity: RoomIdentity;
    readonly document: RoomDocument;
    readonly link: RoomLink;
    private readonly stops: (() => void)[] = [];
    round = 0;

    closed = false;

    private changed: (change: RoomChange) => void = () => {};

    play?: RoomPlay;
    /** The room is out of reach. The next heartbeat that gets through ends this, unless the room is lost. */
    offline = false;
    /** The page cannot return by itself: refused, signed out, replaced by another tab or out of attempts. */
    private lost = false;
    /** The newest drawing of a room that is lost, with what could not be saved in it. */
    private copy?: FjordWorld;
    private constructor(
        identity: RoomIdentity,
        document: RoomDocument,
        entry: RoomEntry
    ) {
        this.access = new HostPermissions(
            identity.director,
            entry.capacity ?? 4,
            (session) => resolvePrincipal(identity.roomRef, session),
            entry.roomId ? undefined : entry.invitation
        );
        this.identity = identity;
        this.document = document;
        this.code = identity.roomRef.groupId;
        this.presence = new RoomPresence(this);
        this.commands = new EditCommands(this);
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
            (proposal) => submitProposal(this, proposal),
            (change) => this.changed(change),
            this.host ? undefined : () => this.document.arrived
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

    static async open(entry: RoomEntry, world: FjordWorld) {
        let session: RoomSession | undefined;
        try {
            const identity = await connectRoom(entry);
            const doc = await RoomDocument.open(
                identity.roomRef,
                identity.epoch,
                (published, restored) => {
                    session?.pointers.prune();
                    session?.edits.receive(published, restored);
                }
            );
            session = new RoomSession(identity, doc, entry);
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
            this.presence.firstRound.resolve();
        }
        else {
            await this.document.follow();
            this.presence.applyRound();
            this.presence.lastPulse = performance.now();
        }
        this.stops.push(watchRoomConnection(this.identity.roomRef, {
            dropped: () => this.pause(),
            lost: () => this.lose()
        }));
        const timer = window.setInterval(() => this.presence.beat(), 500);
        this.stops.push(() => clearInterval(timer));
        this.presence.beat();
        await this.presence.firstRound.promise;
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
        return this.document.restore(revision, expected, () => resolveRestoreRefusal(this));
    }

    verdict(result: Verdict) {
        if (result.error) {
            this.leases.refuse(result.id);
        }
        this.edits.verdict(result);
    }
    command(sender: string, command: Command) {
        return this.commands.command(sender, command);
    }
    signal(sender: string, data: Signal) {
        receiveSignal(this, sender, data);
    }

    refreshControls() {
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
        this.presence.beat();
    }

    setPlaying(playing: boolean) {
        if (this.host) {
            void changeRound(this, playing);
        }
    }
    tell(notice: string) {
        this.changed({ notice });
    }
    transition(round: number, playing: boolean) {
        this.leases.clear();
        this.signals.clear();
        this.reviews.prune();
        this.pointers.clear();
        this.commands.inbox.clear();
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

    /** What the player sees, for their own copy: also what the room has not saved yet. */
    get world() {
        return this.copy ?? this.edits.shown;
    }

    get returning() {
        return this.offline && !this.lost && !this.closed;
    }

    pause() {
        if (!this.closed && !this.offline) {
            this.interrupt('returning');
        }
    }

    lose() {
        if (!this.closed && !this.lost) {
            this.lost = true;
            this.copy = this.edits.computeCopy();
            this.document.stopPublishing();
            this.interrupt('lost');
        }
    }

    private interrupt(interruption: Interruption) {
        this.offline = true;
        this.pointers.clear();
        this.leases.clear();
        this.signals.clear();
        this.reviews.prune();
        this.presence.pendingPulse = undefined;
        this.presence.firstRound.resolve();
        // What the host drew goes out once they are back. The host may refuse a guest's edit meanwhile.
        if (this.lost || !this.host) {
            this.edits.clear();
        }
        const notice = connectionNotice(this.host, interruption);
        // Only the host's page simulates a round, so its round goes on until the room is lost.
        const ended = this.play && (this.lost || !this.host);
        if (ended) {
            this.play = undefined;
        }
        this.changed({
            ...(ended ? { playing: false } : {}),
            world: this.world,
            resetHistory: true,
            notice
        });
    }

    /** A guest re-enters the round the host reports, as a player who joins it does. */
    resume(round: number, playing: boolean) {
        if (!this.returning) {
            return;
        }
        this.offline = false;
        if (round !== this.round || playing && !this.play) {
            this.transition(round, playing);
            return;
        }
        this.changed({ world: this.world, resetHistory: true, notice: 'You are back in the room.' });
    }
    async close() {
        this.closed = true;
        this.pointers.close();
        this.leases.clear();
        this.signals.clear();
        this.reviews.prune();
        this.presence.pendingPulse = undefined;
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
