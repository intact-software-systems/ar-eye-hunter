import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
import { HostedRoomMoveList } from '@shared-web/browser/rooms/move-list/host/hosted-room-move-list.ts';
import { decodeRoomMoveListFrame, type RoomMoveListFrame } from '@shared-web/browser/rooms/move-list/host/room-move-list-frame.ts';
import type { RoomMoveListLink } from '@shared-web/browser/rooms/move-list/host/room-move-list-link.ts';
import type { RoomMoveListPlace } from '@shared-web/browser/rooms/move-list/room-move-list-place.ts';
import { RoomDirectorSuccessionRuntime } from '@shared-web/game/director/room-director-succession-runtime.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';
import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import { validateRallarJsonPayload } from '@shared/api/rallar-validation.ts';
import { changeRoomDirectorSuccession } from '@shared/api/room-directors/change-room-director-succession.ts';
import {
    observeRoomDirectorLoss,
    observeRoomDirectorMembership,
    observeRoomDirectorPresence,
    recoverRoomDirector
} from '@shared/api/room-directors/room-director-succession-presence.ts';
import { readRoomDirectorSuccession, type RoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import { createManualTimers } from '../../../../shared/resilience/manual-timers.ts';
import { createGroupSnapshotFixture } from '../../../authoritative-group-fixtures.ts';

export const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const LEASE_MS = 60_000;
const LATENCY_MS = 10;

export interface CarriedFrame {
    readonly frame: RoomMoveListFrame;
    readonly from: string;
    readonly to: string;
    readonly route: RoomMoveListLink.Route;
}

export class MemoryStorage {
    readonly items = new Map<string, string>();
    getItem(key: string): string | null {
        return this.items.get(key) ?? null;
    }
    setItem(key: string, value: string): void {
        this.items.set(key, value);
    }
    removeItem(key: string): void {
        this.items.delete(key);
    }
}

/** One player's page: a real hosted list over the simulated room. Its session has the player's name. */
export class SimulatedBrowser {
    readonly name: string;
    readonly storage: MemoryStorage;
    readonly updates: RoomMoveListPlace.Update[] = [];
    /** The room as this page last heard of it. */
    view: GroupSnapshot;
    isConnected = true;
    /** The room's events do not reach this page. */
    isDeaf = false;
    /** When this page stood still and so stopped renewing its lease; null once it read the room again. */
    stoodStillAtMs: number | null = null;
    list: HostedRoomMoveList;
    events: HostedRoomMoveList.RoomEvents | null = null;
    hear: RoomMoveListLink.Listener | null = null;
    private readonly room: SimulatedMoveListRoom;
    /** What waits until the page runs again; null while it runs. */
    private waiting: (() => void | Promise<void>)[] | null = null;

    constructor(room: SimulatedMoveListRoom, name: string, storage = new MemoryStorage()) {
        this.room = room;
        this.name = name;
        this.storage = storage;
        this.view = room.snapshot;
        this.list = room.createList(this);
        this.list.watch((update) => {
            this.updates.push(update);
        }, undefined);
    }

    get last(): RoomMoveListPlace.Update {
        return this.updates.at(-1)!;
    }

    /** Every move the page's listener got, in order, without the ones of a replaced list. */
    get moves(): readonly RoomMoveList.Move[] {
        let listId: string | undefined;
        let moves: RoomMoveList.Move[] = [];
        for (const update of this.updates) {
            if (update.status === 'current') {
                moves = update.list?.listId === listId ? [...moves, ...update.moves] : [...update.moves];
                listId = update.list?.listId;
            }
        }
        return moves;
    }

    /** Runs a timer or an event of this page now, or once the page no longer stands still. */
    async run(task: () => void | Promise<void>): Promise<void> {
        if (this.waiting === null) {
            return await task();
        }
        this.waiting.push(task);
    }

    standStill(): void {
        this.waiting = [];
        this.stoodStillAtMs = this.room.timers.nowMs();
    }

    async runAgain(): Promise<void> {
        const tasks = this.waiting ?? [];
        this.waiting = null;
        for (const task of tasks) {
            await task();
        }
    }

    open(listId: string): ReturnType<HostedRoomMoveList['change']> {
        return this.change({ action: 'open', listId, rulesId: 'rules@1' }, `open-${listId}-by-${this.name}-000000`);
    }

    append(expectedNumber: number, value: ApiJsonValue, requestId = `append-${expectedNumber}-by-${this.name}-00000`) {
        return this.change({ action: 'append', listId: 'list-1', expectedNumber, value }, requestId);
    }

    report(lastNumber: number, value: ApiJsonValue) {
        return this.change({ action: 'report', listId: 'list-1', lastNumber, value }, `report-${lastNumber}-by-${this.name}-00000`);
    }

    change(change: RoomMoveListPlace.ChangeInput['change'], requestId: string): ReturnType<HostedRoomMoveList['change']> {
        return this.list.change({ change, requestId, signal: undefined });
    }
}

/**
 * A room with a server that keeps only members, sessions and the director, by the server's own rules, and a carrier that
 * can lose, double and delay each frame, and takes none over the size of one message. The clock moves by hand.
 */
export class SimulatedMoveListRoom {
    readonly timers = createManualTimers(1_000_000);
    readonly browsers = new Map<string, SimulatedBrowser>();
    readonly carried: CarriedFrame[] = [];
    readonly directorCommands: RoomDirectorSuccession.Command[] = [];
    /** The delays at which copies of one frame arrive; none loses it. */
    carry: (frame: CarriedFrame) => readonly number[] = () => [LATENCY_MS];
    /** How much later a page hears of a change of the room. It is independent of the frames, so a frame can come first. */
    roomEventDelay: (to: string) => number = () => LATENCY_MS;
    /** Runs when a page is about to read the room's director. */
    directorRead: () => void = () => {};
    /** Runs when a page has sent a director command. The server takes it a little later, whether or not the page still waits. */
    directorCommandSent: () => void = () => {};
    snapshot: GroupSnapshot;

    constructor(names: readonly string[], spectators: readonly string[] = []) {
        const snapshot = createGroupSnapshotFixture({ ...ROOM, sessionIds: names });
        this.snapshot = {
            ...snapshot,
            members: snapshot.members.map((member) => spectators.includes(member.principalId) ? { ...member, role: 'spectator' } : member),
            activeSessions: snapshot.activeSessions.map((session) => ({
                ...session,
                expiresAtEpochMs: this.timers.nowMs() + LEASE_MS
            }))
        };
        names.forEach((name) => this.enter(name));
    }

    browser(name: string): SimulatedBrowser {
        return this.browsers.get(name)!;
    }

    get hostName(): string | undefined {
        return readRallarGroupDirectorAppointment(this.snapshot.group.metadata)?.sessionId;
    }

    enter(name: string, storage?: MemoryStorage): SimulatedBrowser {
        const browser = new SimulatedBrowser(this, name, storage);
        this.browsers.set(name, browser);
        return browser;
    }

    /** The page is gone at once, and the server sees its socket close. */
    vanish(name: string): MemoryStorage {
        const browser = this.browser(name);
        browser.list.close();
        this.browsers.delete(name);
        this.closeSession(name);
        return browser.storage;
    }

    /** The page loads again in the same tab: it keeps its session and, unless told otherwise, the tab's storage. */
    reload(name: string, storage?: MemoryStorage): SimulatedBrowser {
        const kept = this.vanish(name);
        return this.return(name, storage ?? kept);
    }

    /** A page of a member that was away opens again. */
    return(name: string, storage: MemoryStorage): SimulatedBrowser {
        this.openSession(name);
        return this.enter(name, storage);
    }

    /** Someone becomes a player of the room now. */
    join(name: string): SimulatedBrowser {
        const [member] = createGroupSnapshotFixture({ ...ROOM, sessionIds: [name] }).members;
        this.snapshot = { ...this.snapshot, members: [...this.snapshot.members, { ...member, role: 'member' }] };
        return this.return(name, new MemoryStorage());
    }

    /** The page lives on without the server. Its direct ways to the others may still carry. */
    disconnect(name: string): void {
        const browser = this.browser(name);
        browser.isConnected = false;
        browser.events?.connectionLost();
        this.closeSession(name);
    }

    reconnect(name: string): void {
        const browser = this.browser(name);
        browser.isConnected = true;
        this.openSession(name);
        browser.events?.connectionReturned();
    }

    /** The page stands still and nobody notices, until the server misses a renewal of its lease. */
    freeze(name: string): void {
        const browser = this.browser(name);
        browser.standStill();
        this.timers.schedule(() => {
            if (browser.stoodStillAtMs !== null) {
                this.closeSession(name);
            }
        }, LEASE_MS);
    }

    /** The player leaves the room for good. */
    leave(name: string): void {
        this.vanish(name);
        const member = this.snapshot.members.find((candidate) => candidate.principalId === name)!;
        const left: GroupMember = { ...member, status: 'left', joined: null, left: member.updated, removed: null, banned: null };
        this.publish({
            ...this.snapshot,
            members: this.snapshot.members.map((candidate) => candidate === member ? left : candidate)
        }, observeRoomDirectorMembership(this.snapshot.group.metadata, left, this.timers.nowMs()));
    }

    changeDirector(actor: RoomDirectorSuccessionRuntime.Seat, command: RoomDirectorSuccession.Command): RoomDirectorOperations.View {
        const nowEpochMs = this.timers.nowMs();
        // The server has every renewal, so a session it still lists is live.
        const activeSessions = this.snapshot.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: nowEpochMs + LEASE_MS }));
        const host = activeSessions.find((session) => session.sessionId === this.hostName);
        const metadata = host ? observeRoomDirectorPresence(this.snapshot.group.metadata, host, nowEpochMs) : this.snapshot.group.metadata;
        const snapshot = { ...this.snapshot, activeSessions, group: { ...this.snapshot.group, metadata } };
        const decision = changeRoomDirectorSuccession({ snapshot, actor, command, nowEpochMs });
        if ('rejectionCode' in decision) {
            throw new Error(decision.message);
        }
        this.directorCommands.push(command);
        this.publish(snapshot, decision.metadata);
        return this.readView();
    }

    private carryDirectorCommand(
        seat: RoomDirectorSuccessionRuntime.Seat,
        command: RoomDirectorSuccession.Command,
        signal: AbortSignal | undefined
    ): Promise<RoomDirectorOperations.View> {
        const { promise, resolve, reject } = Promise.withResolvers<RoomDirectorOperations.View>();
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        this.timers.schedule(() => {
            try {
                resolve(this.changeDirector(seat, command));
            }
            catch (error) {
                reject(error);
            }
        }, LATENCY_MS);
        this.directorCommandSent();
        return promise;
    }

    async advance(byMs: number): Promise<void> {
        await settleTasks();
        for (const untilMs = this.timers.nowMs() + byMs; this.timers.nowMs() < untilMs;) {
            await this.timers.advanceTo(Math.min(untilMs, this.timers.nowMs() + LATENCY_MS));
            await settleTasks();
        }
    }

    /** The answer to a change, with as much time as it needs. */
    async answer<Answer>(change: Promise<Answer>): Promise<Answer> {
        let isAnswered = false;
        const settle = (): void => {
            isAnswered = true;
        };
        change.then(settle, settle);
        while (!isAnswered) {
            await this.advance(LATENCY_MS);
        }
        return await change;
    }

    createList(browser: SimulatedBrowser): HostedRoomMoveList {
        const { name } = browser;
        const readSnapshot = () => this.toOwnView(browser);
        const compareDeadline = (deadlineMs: number) => this.timers.nowMs() >= deadlineMs ? 'at-or-after' as const : 'before' as const;
        return new HostedRoomMoveList({
            room: ROOM,
            timers: this.timersOf(browser),
            storage: browser.storage,
            session: () => ({ clientId: name, sessionId: name }) as AuthSession,
            isConnected: () => browser.isConnected,
            readSnapshot,
            refreshSnapshot: async () => {
                if (!browser.isConnected) {
                    throw new Error('The server is out of reach.');
                }
                browser.view = this.snapshot;
                browser.stoodStillAtMs = null;
            },
            nowEpochMs: () => this.timers.nowMs(),
            compareDeadline,
            createSuccession: (seat) =>
                new RoomDirectorSuccessionRuntime({
                    rooms: {
                        readDirector: async (_room, { signal } = {}) => {
                            this.directorRead();
                            signal?.throwIfAborted();
                            return this.readView();
                        },
                        watchDirector: () => () => {},
                        changeDirector: async (_room, command, _requestId, { signal } = {}) => {
                            signal?.throwIfAborted();
                            return await this.carryDirectorCommand(seat, command, signal);
                        }
                    },
                    session: { roomRef: ROOM, snapshot: readSnapshot },
                    seat,
                    policy: { reconnectWindowMs: 60_000, deputyWindowMs: 2_000, deputyPrincipalId: null },
                    compareDeadline,
                    appointed: () => {}
                }),
            link: {
                send: (frame, address) => this.send(name, frame, address),
                listen: (listener) => {
                    browser.hear = listener;
                    return () => {
                        browser.hear = null;
                    };
                }
            },
            subscribe: (events) => {
                browser.events = events;
                return () => {
                    browser.events = null;
                };
            }
        });
    }

    private timersOf(browser: SimulatedBrowser): Timers {
        return {
            nowMs: () => this.timers.nowMs(),
            schedule: (run, delayMs) => {
                let isCancelled = false;
                const cancel = this.timers.schedule(
                    () => browser.run(() => isCancelled ? undefined : run()),
                    delayMs
                );
                return () => {
                    isCancelled = true;
                    cancel();
                };
            }
        };
    }

    private send(from: string, frame: RoomMoveListFrame, { sessionId, route }: RoomMoveListLink.Address): void {
        const text = JSON.stringify(frame);
        if (!validateRallarJsonPayload(frame).ok) {
            return;
        }
        for (const { name: to } of this.browsers.values()) {
            if (to !== sessionId) {
                continue;
            }
            const carried = { frame, from, to, route };
            this.carried.push(carried);
            this.carry(carried).forEach((delayMs) =>
                this.timers.schedule(() => {
                    const receiver = this.browsers.get(to);
                    void receiver?.run(() =>
                        receiver.hear?.(decodeRoomMoveListFrame(JSON.parse(text)), {
                            sessionId: from,
                            route: route === 'stored' ? 'direct-or-stored' : route
                        })
                    );
                }, delayMs)
            );
        }
    }

    /** The server sees the session end, and its page does not notice. */
    loseSession(name: string): void {
        this.closeSession(name);
    }

    restoreSession(name: string): void {
        this.openSession(name);
    }

    private closeSession(name: string): void {
        const nowMs = this.timers.nowMs();
        this.publish({
            ...this.snapshot,
            activeSessions: this.snapshot.activeSessions.filter((session) => session.sessionId !== name)
        }, this.hostName === name ? observeRoomDirectorLoss(this.snapshot.group.metadata, nowMs) : undefined);
    }

    private openSession(name: string): void {
        const nowMs = this.timers.nowMs();
        const [pattern] = createGroupSnapshotFixture({ ...ROOM, sessionIds: [name] }).activeSessions;
        this.publish({
            ...this.snapshot,
            activeSessions: [...this.snapshot.activeSessions, { ...pattern, expiresAtEpochMs: nowMs + LEASE_MS }]
        }, recoverRoomDirector(this.snapshot.group.metadata, { principalId: name, sessionId: name }, nowMs));
    }

    /** Every connected page hears of the change a little later. */
    private publish(snapshot: GroupSnapshot, metadata: ApiJsonObject = snapshot.group.metadata): void {
        const snapshotVersion = this.snapshot.group.snapshotVersion + 1;
        const next = { ...snapshot, group: { ...snapshot.group, metadata, snapshotVersion } };
        this.snapshot = next;
        for (const name of this.browsers.keys()) {
            this.timers.schedule(() => {
                const browser = this.browsers.get(name);
                void browser?.run(() => {
                    if (browser.isConnected && !browser.isDeaf && browser.view.group.snapshotVersion < snapshotVersion) {
                        browser.view = next;
                        browser.events?.roomChanged();
                    }
                });
            }, this.roomEventDelay(name));
        }
    }

    /** A page renews its own lease, and learns nothing of the renewals of others. */
    private toOwnView({ name, view, isConnected, stoodStillAtMs }: SimulatedBrowser): GroupSnapshot {
        if (!isConnected) {
            return view;
        }
        const nowMs = stoodStillAtMs ?? this.timers.nowMs();
        const own = { principalId: name, sessionId: name, expiresAtEpochMs: nowMs + LEASE_MS };
        const succession = readRoomDirectorSuccession(view.group.metadata);
        // Its renewals never paused, so a lease that this view still shows did not end in between.
        const renewedAtMs = succession?.loss === null ? Math.min(nowMs, (succession.directorLeaseExpiresAtEpochMs ?? nowMs) - 1) : nowMs;
        return {
            ...view,
            group: { ...view.group, metadata: observeRoomDirectorPresence(view.group.metadata, own, renewedAtMs) },
            activeSessions: view.activeSessions.map((session) => session.sessionId === name ? { ...session, ...own } : session)
        };
    }

    private readView(): RoomDirectorOperations.View {
        const { metadata, snapshotVersion } = this.snapshot.group;
        return {
            revision: snapshotVersion,
            appointment: readRallarGroupDirectorAppointment(metadata) ?? null,
            succession: readRoomDirectorSuccession(metadata)
        };
    }
}

/** Lets the promises that a timer or a frame started run to their next wait. */
function settleTasks(): Promise<void> {
    return new Promise((resolve) => setImmediate(resolve));
}
