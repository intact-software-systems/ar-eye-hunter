import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { changeRoomDirectorSuccession } from '@shared/api/room-directors/change-room-director-succession.ts';
import type { RoomCheckpoint } from '@shared/api/room-directors/room-checkpoint.ts';
import {
    decodeRoomDirectorSuccessionCommand,
    readRoomDirectorSuccession
} from '@shared/api/room-directors/room-director-succession-record.ts';
import type { RoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';

import type { WorkshopConnection } from '../../../../apps/dropworks/src/multiplayer/workshop-connection.ts';
import { WorkshopDrafts } from '../../../../apps/dropworks/src/multiplayer/workshop-drafts.ts';
import {
    decodeWorkshopPacket,
    WORKSHOP_PROTOCOL
} from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import type { WorkshopPacket } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import type { WorkshopTransport } from '../../../../apps/dropworks/src/multiplayer/workshop-transport.ts';
import { createDefaultApiMiddlewareTestDouble } from '../../shared-web/api-middleware-test-double.ts';
import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';
import { createManualTimers } from '../../shared/resilience/manual-timers.ts';
import { waitUnanswered } from './manual-answer-limits.ts';

export namespace FakeWorkshopRoom {
    /** One control packet a seat sent, as the room's WebSocket topic carried it. */
    export interface Sent {
        readonly from: string;
        readonly packet: WorkshopPacket.Control;
        readonly recipients: readonly string[] | undefined;
    }

    /** Whether the wire delivers a packet; a false answer loses it. */
    export type Delivery = (sent: Sent, to: string) => boolean;

    /** The reads a seat's reconnect makes. */
    export type Read = 'session' | 'director' | 'checkpoint';
}

/** Every seat holds its presence lease through the test. */
const LEASE_END_MS = 1_000_000_000;

/**
 * One workshop room shared by every seat a test opens: its roster, its director metadata judged by the server rule,
 * its saved drawing with the server's revision check, and a WebSocket topic that decodes what it carries as a
 * receiving build would.
 */
export class FakeWorkshopRoom {
    readonly roomRef: GroupRef = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'workshop' };
    readonly sent: FakeWorkshopRoom.Sent[] = [];
    delivers: FakeWorkshopRoom.Delivery = () => true;
    /** When set, the server refuses every director command with this message. */
    refusesDirectorCommands: string | undefined = undefined;
    /** Whether a checkpoint save is lost on its way, before the server judges it. */
    losesSave: (drawing: RoomCheckpoint.Save['value']) => boolean = () => false;
    /** Whether a save gets no answer in time; the server still holds it and may commit it later. */
    givesUpSave: (drawing: RoomCheckpoint.Save['value']) => boolean = () => false;
    /** The one read the server never answers. */
    unanswered: FakeWorkshopRoom.Read | undefined = undefined;
    /** The session of every checkpoint read the server got. */
    readonly checkpointReads: string[] = [];
    /** What a checkpoint read waits for before its answer; a rejection loses the answer. */
    beforeCheckpointAnswer: () => Promise<void> = () => Promise.resolve();
    /** Sessions the room's snapshot leaves out for a while, as after a missed presence renewal. */
    readonly absent = new Set<string>();
    /** When set, no device stores another unsent edit: the write fails with this message. */
    failsDeviceWrites: string | undefined = undefined;
    nowMs = 1_000;
    private room: GroupSnapshot;
    private directorRevision = 0;
    private readonly receivers = new Map<string, WorkshopTransport.Receiver>();
    private readonly directorWatchers = new Set<(observation: RoomDirectorOperations.Observation) => void>();
    private savesHeld: Promise<void> | undefined;
    private commitLate: (() => void) | undefined = undefined;
    private directorNewsHeld = false;
    /** What each session's device stores of its unsent edits: a reload of the seat finds it again. */
    private readonly devices = new Map<string, Map<string, WorkshopDrafts.Stored>>();
    /** The checkpoint row: the server keeps it beside the room, never in the room snapshot. */
    private checkpoint: RoomCheckpoint | null = null;

    /** The first session owns the room; principal and session ids are the same. */
    constructor(sessionIds: readonly string[]) {
        const room = createGroupSnapshotFixture({ ...this.roomRef, sessionIds });
        this.room = {
            ...room,
            activeSessions: room.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: LEASE_END_MS }))
        };
    }

    snapshot(): GroupSnapshot {
        const activeSessions = this.room.activeSessions.filter((seat) => !this.absent.has(seat.sessionId));
        return { ...this.room, activeSessions };
    }

    /** The room's latest save, as the checkpoint read answers it. */
    getSavedCheckpoint(): RoomCheckpoint | null {
        return this.checkpoint;
    }

    /** A seat's connection over this room, with its device's unsent edits and a heartbeat the test runs by hand. */
    connect(sessionId: string, initialBoard: string): FakeWorkshopSeat {
        const device = this.devices.get(sessionId) ?? new Map<string, WorkshopDrafts.Stored>();
        this.devices.set(sessionId, device);
        const store = createDeviceStore(device);
        const set: WorkshopDrafts.Store['set'] = async (key, value) => {
            if (this.failsDeviceWrites !== undefined) {
                throw new Error(this.failsDeviceWrites);
            }
            await store.set(key, value);
        };
        return new FakeWorkshopSeat({
            drafts: new WorkshopDrafts({ store: { ...store, set }, roomRef: this.roomRef }),
            sessionId,
            initialBoard,
            room: this,
            rooms: this.createRooms(sessionId),
            transport: this.createTransport(sessionId)
        });
    }

    /** Holds every checkpoint save until the returned release runs; the saves then reach the server in order. */
    holdSaves(): () => void {
        const { promise, resolve } = Promise.withResolvers<void>();
        this.savesHeld = promise;
        return () => {
            this.savesHeld = undefined;
            resolve();
        };
    }

    /** The server commits the save a seat gave up. */
    commitLateSave(): void {
        if (this.commitLate === undefined) {
            throw new Error('Expected a save that was given up.');
        }
        this.commitLate();
        this.commitLate = undefined;
    }

    async answerRead(read: FakeWorkshopRoom.Read, signal: AbortSignal | undefined): Promise<void> {
        if (this.unanswered === read) {
            await waitUnanswered(signal);
        }
    }

    /** Keeps each director change from the seats until the returned release runs; the server applies it at once. */
    holdDirectorNews(): () => void {
        this.directorNewsHeld = true;
        return () => {
            this.directorNewsHeld = false;
            this.announceDirector();
        };
    }

    /** Delivers a value another build sent, decoded as this build decodes it. */
    deliverRaw(from: string, to: string, value: object): void {
        this.receivers.get(to)?.({ packet: decodeWorkshopPacket(value), senderId: from });
    }

    private createRooms(sessionId: string): WorkshopConnection.Rooms {
        const seat = { principalId: sessionId, sessionId };
        return {
            saveCheckpoint: async ({ save }) => {
                await this.savesHeld;
                if (this.losesSave(save.value)) {
                    throw new Error('The server did not answer.');
                }
                if (this.givesUpSave(save.value)) {
                    this.commitLate = () => this.writeCheckpoint(seat, save);
                    throw new Error('The room did not answer in time.');
                }
                return this.writeCheckpoint(seat, save);
            },
            readCheckpoint: async (_room, options) => {
                this.checkpointReads.push(sessionId);
                await this.answerRead('checkpoint', options?.signal);
                await this.beforeCheckpointAnswer();
                return this.checkpoint;
            },
            readDirector: async (_room, options) => {
                await this.answerRead('director', options?.signal);
                return this.readView();
            },
            watchDirector: (_room, listener) => this.watchDirector(listener),
            changeDirector: async (_room, command) => this.changeDirector(seat, command),
            onChange: () => () => {},
            join: async () => this.room
        };
    }

    private createTransport(own: string): WorkshopConnection.Dependencies['transport'] {
        return {
            listen: (receiver) => {
                this.receivers.set(own, receiver);
                return () => this.receivers.delete(own);
            },
            sendControl: (packet, recipients) => this.carry({ from: own, packet, recipients }),
            sendLive: async () => {}
        };
    }

    private carry(sent: FakeWorkshopRoom.Sent): void {
        this.sent.push(sent);
        for (const to of [...this.receivers.keys()]) {
            const addressed = sent.recipients?.includes(to) ?? true;
            if (to !== sent.from && addressed && this.delivers(sent, to)) {
                this.deliverRaw(sent.from, to, { ...sent.packet, protocol: WORKSHOP_PROTOCOL });
            }
        }
    }

    /** The server's director fence and optimistic revision check, then the save. */
    private writeCheckpoint(
        seat: { principalId: string; sessionId: string; },
        save: RoomCheckpoint.Save
    ): RoomCheckpoint {
        const { expectedDirectorEpoch, expectedRevision, value } = save;
        const appointment = readRallarGroupDirectorAppointment(this.room.group.metadata);
        if (
            appointment?.epoch !== expectedDirectorEpoch || appointment.sessionId !== seat.sessionId ||
            appointment.principalId !== seat.principalId
        ) {
            throw createDirectorChangedError();
        }
        if (expectedRevision !== (this.checkpoint?.revision ?? 0)) {
            throw new Error('The checkpoint revision moved on.');
        }
        this.checkpoint = { revision: expectedRevision + 1, value };
        return this.checkpoint;
    }

    private watchDirector(listener: (observation: RoomDirectorOperations.Observation) => void): () => void {
        this.directorWatchers.add(listener);
        return () => this.directorWatchers.delete(listener);
    }

    private changeDirector(
        seat: { principalId: string; sessionId: string; },
        command: RoomDirectorSuccession.Command
    ): RoomDirectorOperations.View {
        if (this.refusesDirectorCommands !== undefined) {
            throw new Error(this.refusesDirectorCommands);
        }
        const decision = changeRoomDirectorSuccession({
            snapshot: this.room,
            actor: seat,
            command: decodeRoomDirectorSuccessionCommand(command),
            nowEpochMs: this.nowMs
        });
        if ('rejectionCode' in decision) {
            throw new Error(decision.message);
        }
        this.room = { ...this.room, group: { ...this.room.group, metadata: decision.metadata } };
        this.directorRevision++;
        if (!this.directorNewsHeld) {
            this.announceDirector();
        }
        return this.readView();
    }

    private announceDirector(): void {
        for (const watcher of this.directorWatchers) {
            watcher({ status: 'current', value: this.readView() });
        }
    }

    private readView(): RoomDirectorOperations.View {
        const metadata = this.room.group.metadata;
        return {
            revision: this.directorRevision,
            appointment: readRallarGroupDirectorAppointment(metadata) ?? null,
            succession: readRoomDirectorSuccession(metadata)
        };
    }
}

interface FakeWorkshopSeatInput {
    readonly drafts: WorkshopDrafts;
    readonly sessionId: string;
    readonly initialBoard: string;
    readonly room: FakeWorkshopRoom;
    readonly rooms: WorkshopConnection.Rooms;
    readonly transport: WorkshopConnection.Dependencies['transport'];
}

type StatusListener = Parameters<WorkshopConnection.Socket['onStatus']>[0];
type AuthListener = Parameters<WorkshopConnection.Auth['onChange']>[0];
type LifecycleListener = Parameters<WorkshopConnection.Socket['onLifecycle']>[0];

/** One seat's socket, clock and session in the room; the test closes the socket, or fails a connect or a session read. */
export class FakeWorkshopSeat {
    /** Everything a connection needs but what the board shows and the seat's lifetime, which the test supplies. */
    readonly dependencies: Omit<WorkshopConnection.Dependencies, 'events' | 'signal'>;
    readonly timers = createManualTimers(0);
    connects = 0;
    failRefresh = false;
    failConnect = false;
    private readonly authListeners = new Set<AuthListener>();
    private open = true;
    private authenticated = true;
    private readonly statusListeners = new Set<StatusListener>();
    private readonly lifecycleListeners = new Set<LifecycleListener>();

    constructor(input: FakeWorkshopSeatInput) {
        const { sessionId, initialBoard, room, rooms, transport, drafts } = input;
        this.dependencies = {
            session: {
                roomRef: room.roomRef,
                snapshot: () => room.snapshot(),
                refresh: async ({ signal }) => {
                    await room.answerRead('session', signal);
                    return this.refresh();
                }
            },
            own: sessionId,
            principalId: sessionId,
            rallar: {
                rooms,
                ws: this.createSocket(),
                auth: {
                    isLoggedIn: () => this.authenticated,
                    onChange: (listener) => {
                        this.authListeners.add(listener);
                        return () => this.authListeners.delete(listener);
                    }
                },
                compareDeadline: (deadlineMs) => room.nowMs >= deadlineMs ? 'at-or-after' : 'before',
                connect: async () => {
                    this.connects++;
                    if (this.failConnect) {
                        throw new TypeError('Failed to fetch');
                    }
                    return createDefaultApiMiddlewareTestDouble();
                },
                disconnect: async () => {}
            },
            transport,
            drafts,
            timers: this.timers,
            isOnline: () => true,
            initialBoard,
            initialInk: [{ style: 'chalk', packed: [300, 400] }]
        };
    }

    /** The server ends the seat: the platform ends the guest session and closes its socket. */
    endSession(): void {
        this.authenticated = false;
        this.closeSocket();
        for (const listener of this.authListeners) {
            listener({ authenticated: false });
        }
    }

    /** Whether a connection still listens to the seat's session. */
    get isFollowed(): boolean {
        return this.authListeners.size > 0;
    }

    closeSocket(): void {
        this.open = false;
        for (const listener of this.statusListeners) {
            listener({ isOpen: false });
        }
    }

    openSocket(): void {
        this.open = true;
        for (const listener of this.statusListeners) {
            listener({ isOpen: true });
        }
    }

    /** The platform ends the whole connection, for the reason it states: its socket is closed first. */
    endConnection(reason: string): void {
        this.closeSocket();
        for (const listener of this.lifecycleListeners) {
            listener({ kind: 'disconnected', reason });
        }
    }

    private refresh(): WorkshopConnection.Session {
        if (this.failRefresh) {
            throw new Error('Connection lost after presence admission');
        }
        return this.dependencies.session;
    }

    private createSocket(): WorkshopConnection.Socket {
        return {
            status: () => ({ isOpen: this.open }),
            onStatus: (listener) => {
                this.statusListeners.add(listener);
                return () => this.statusListeners.delete(listener);
            },
            onLifecycle: (listener) => {
                this.lifecycleListeners.add(listener);
                return () => this.lifecycleListeners.delete(listener);
            }
        };
    }
}

/** The refusal the server sends for a save under an appointment that has ended. */
function createDirectorChangedError(): ApiHttpError {
    const failure = {
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code: 'room-director-changed',
        status: 409,
        message: 'The requesting session no longer holds this room director appointment.',
        issues: null,
        denial: null,
        retry: null
    };
    return new ApiHttpError('PUT', '/groups/workshop', 409, JSON.stringify(failure));
}

/** A device store: a map that answers reads from memory, as Rallar Data does once hydrated. */
export function createDeviceStore(stored: Map<string, WorkshopDrafts.Stored>): WorkshopDrafts.Store {
    return {
        read: (key) => stored.get(key),
        set: async (key, value) => {
            stored.set(key, value);
        },
        delete: async (key) => stored.delete(key),
        close: async () => true
    };
}

/** Lets every queued workshop operation and every packet it sends run to rest. */
export async function settleWorkshop(): Promise<void> {
    for (let turn = 0; turn < 20; turn++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}
