import { rallar, type RallarRoomSession } from '@shared-web/browser/rallar.ts';
import {
    PLAYER_HOSTED_ROOM_DIRECTOR_POLICY,
    RoomDirectorSuccessionRuntime
} from '@shared-web/game/director/room-director-succession-runtime.ts';
import {
    createRallarGameMatch,
    createRallarGameMatchClock,
    type RallarGameEnvelope,
    type RallarGameMatchConfig,
    type RallarGameMatchHandle
} from '@shared-web/game/mod.ts';

import type { FriendDiagnostics } from '../diagnostics/friend.ts';
import type { TableRules, TurnState } from '../table-match.ts';
import {
    computeOnlineView,
    shouldResetBoard,
    type OnlineView
} from './online-view.ts';
import { TableAuthority } from './table-authority.ts';
import { TableCommands, type TableAction } from './table-commands.ts';
import { TablePresence } from './table-presence.ts';
import {
    compareSnapshots,
    isTableIntent,
    isTableSnapshot,
    sameParticipant,
    type PositionDecoder,
    type TableDecoder,
    type TableIntent,
    type TableSnapshot
} from './table-protocol.ts';

export type { OnlineView } from './online-view.ts';

const protocol = 'rallar-table/v1';
const retryMs = 2_000;
const idleSyncMs = 5_000;
const hostLossMs = 8_000;
const matchClock = createRallarGameMatchClock({
    server: rallar,
    nowMonotonicMs: () => performance.now(),
    nowDeviceEpochMs: () => Date.now()
});

export namespace OnlineTable {
    export interface Config<P extends TurnState, A> {
        readonly series?: string;
        readonly resuming?: boolean;
        readonly diagnostics?: FriendDiagnostics;
        readonly room: Pick<RallarRoomSession, 'roomRef' | 'snapshot'>;
        readonly rules: TableRules<P, A>;
        readonly isAction: TableDecoder<A>;
        readonly isPosition: PositionDecoder<P>;
        readonly changed: (view: OnlineView<P>) => void;
    }
    export interface Dependencies<P extends TurnState, A> extends TablePresence.Connection {
        createGameMatch(
            config: Omit<RallarGameMatchConfig<never, TableIntent<A>, TableSnapshot<P>, never>, 'rallar' | 'nowEpochMs'>
        ): Pick<
            RallarGameMatchHandle<never, TableIntent<A>, TableSnapshot<P>, never>,
            'start' | 'stop' | 'sendIntent' | 'publishSnapshot' | 'requestSync'
        >;
        newId(): string;
    }
}

/** A room-bound, cancelable match. All turns use the same director decision path. */
export class OnlineTable<P extends TurnState, A> {
    private readonly config: OnlineTable.Config<P, A>;
    private readonly dependencies: OnlineTable.Dependencies<P, A>;
    private readonly controller = new AbortController();
    private readonly presence: TablePresence;
    private readonly match: Pick<
        RallarGameMatchHandle<never, TableIntent<A>, TableSnapshot<P>, never>,
        'start' | 'stop' | 'sendIntent' | 'publishSnapshot' | 'requestSync'
    >;
    private authority: TableAuthority<P, A> | undefined;
    private snapshot: TableSnapshot<P> | undefined;
    private readonly commands: TableCommands<P, A>;
    private timer: ReturnType<typeof setInterval> | undefined;
    private started = false;
    private ended = false;
    private needsSync = true;
    private boardGeneration = 0;
    private syncAt = -Infinity;
    private message = '';

    constructor(config: OnlineTable.Config<P, A>, dependencies = createDefaultDependencies<P, A>(config.room)) {
        this.config = config;
        this.dependencies = dependencies;
        this.presence = new TablePresence({ ...dependencies, room: config.room, protocol });
        this.match = dependencies.createGameMatch({
            protocol,
            topicId: `room.table.${config.rules.id}` + (config.series ? '.' + config.series : ''),
            roomRef: config.room.roomRef,
            directorAppointmentPolicy: 'metadata-owner-admin',
            autoSnapshotIntervalMs: false,
            readSnapshot: () => {
                const snapshot = this.readSnapshot();
                return snapshot && { ...snapshot, resync: true };
            },
            onIntent: (envelope) => this.receiveIntent(envelope),
            onSnapshot: (envelope) => this.receiveSnapshot(envelope)
        });
        this.commands = new TableCommands({
            principal: this.presence.principal,
            signal: this.controller.signal,
            timeoutMs: retryMs,
            newId: dependencies.newId,
            now: dependencies.nowMonotonicMs,
            sendIntent: (intent) => {
                const send = this.match.sendIntent(intent);
                config.diagnostics?.observeSend(send, true);
                return send;
            }
        });
    }

    async start(): Promise<void> {
        if (this.started || this.controller.signal.aborted) {
            return;
        }
        this.started = true;
        this.publish();
        try {
            await this.match.start();
            if (this.controller.signal.aborted) {
                return;
            }
            if (this.presence.isCreator) {
                await this.startAuthority();
            }
            if (this.isActive()) {
                this.timer = setInterval(() => this.tick(), 500);
                this.tick();
            }
        }
        catch {
            if (!this.controller.signal.aborted) {
                this.end('Unable to start the table. Leave and create a new game.');
            }
        }
    }

    play(action: A): void {
        const view = this.view();
        if (view.canPlay) {
            this.submit({ kind: 'turn', action });
        }
        else if (!view.connected) {
            this.commands.reportMissedTurn(this.snapshot);
            this.publish();
        }
    }

    resign(): void {
        const view = this.view();
        if (this.snapshot?.phase === 'active' && view.connected && !view.pending) {
            this.submit({ kind: 'resign' });
        }
    }

    rematch(): void {
        if (this.view().canRematch) {
            this.submit({ kind: 'rematch' });
        }
    }

    sync(): void {
        this.needsSync = true;
        this.syncAt = -Infinity;
        this.tick();
    }

    stop(): void {
        if (this.controller.signal.aborted) {
            return;
        }
        this.controller.abort();
        this.authority = undefined;
        clearInterval(this.timer);
        this.commands.stop();
        this.match.stop();
    }

    private isActive(): boolean {
        return !this.controller.signal.aborted && !this.ended;
    }

    private hostKey(): string {
        const { applicationId, workspaceId, groupId } = this.config.room.roomRef;
        return JSON.stringify([
            'rallar-table:host',
            applicationId,
            workspaceId,
            groupId,
            this.presence.owner,
            this.config.series ?? ''
        ]);
    }

    saveForReload(): void {
        this.authority?.saveForReload(this.hostKey());
    }

    private async startAuthority(): Promise<void> {
        const epoch = await this.presence.hostEpoch(this.config, this.controller.signal);
        if (this.controller.signal.aborted) {
            return;
        }
        if (typeof epoch === 'string') {
            this.end(epoch);
            return;
        }
        this.authority = new TableAuthority({
            rules: this.config.rules,
            owner: this.presence.owner,
            epoch,
            newId: this.dependencies.newId
        });
        if (this.config.resuming && !this.authority.restore(this.hostKey(), this.config.isPosition)) {
            this.end('The previous host state is gone. Leave and create a new game.');
            return;
        }
        this.snapshot = this.authority.snapshot();
        this.needsSync = false;
    }

    private tick(): void {
        if (!this.isActive()) {
            return;
        }
        const connection = this.presence.observe(this.snapshot?.epoch, hostLossMs);
        if (connection === 'closed' || connection === 'lost') {
            this.end('The original host is gone. Leave and create a new game.');
            return;
        }
        if (connection === 'waiting') {
            this.needsSync = true;
            this.syncAt = -Infinity;
            this.publish();
            return;
        }
        this.needsSync ||= connection === 'changed' || this.commands.needsReconciliation();
        this.reconcile();
        this.publish();
    }

    private reconcile(): void {
        const now = this.dependencies.nowMonotonicMs();
        const interval = this.needsSync ? retryMs : idleSyncMs;
        if ((this.needsSync || !this.authority) && now - this.syncAt >= interval) {
            this.requestSnapshot();
        }
        const snapshot = this.snapshot;
        const local = this.presence.localParticipant();
        if (this.needsSync || !snapshot || !local) {
            return;
        }
        if (!snapshot.seats.some((seat) => sameParticipant(seat, local))) {
            this.commands.confirmReadiness(snapshot);
        }
        else {
            this.commands.retryAfterSync();
        }
    }

    private requestSnapshot(): void {
        this.syncAt = this.dependencies.nowMonotonicMs();
        if (this.authority) {
            this.acceptSnapshot(this.authority.snapshot());
        }
        else {
            const send = this.match.requestSync({ reason: 'table-reconcile' });
            this.config.diagnostics?.observeSend(send);
            void send.catch(
                () => {/* Periodic reconciliation retries. */}
            );
        }
    }

    private submit(action: TableAction<A>): void {
        const snapshot = this.snapshot;
        if (!snapshot || !this.isActive()) {
            return;
        }
        this.commands.submit(snapshot, action);
        this.publish();
    }

    private readSnapshot(): TableSnapshot<P> | undefined {
        return this.presence.hostSnapshot(this.authority?.snapshot());
    }

    private receiveIntent(envelope: RallarGameEnvelope<TableIntent<A>>): void {
        const authenticated = this.presence.authenticatedSender(envelope);
        const authority = this.authority;
        if (
            !authority || !authenticated || envelope.kind !== 'intent' || !this.readSnapshot() ||
            !isTableIntent(envelope.payload, this.config.isAction)
        ) {
            return;
        }
        const snapshot = authority.decide(authenticated.sender, envelope.payload, authenticated.participants);
        this.acceptSnapshot(snapshot);
        const send = this.match.publishSnapshot(snapshot, { reliable: true });
        this.config.diagnostics?.observeSend(send);
        void send.catch(
            () => {/* Peers can request the current full snapshot. */}
        );
    }

    private receiveSnapshot(envelope: RallarGameEnvelope<TableSnapshot<P>>): void {
        if (!this.isActive()) {
            return;
        }
        const authenticated = this.presence.authenticatedSender(envelope);
        if (
            !sameParticipant(authenticated?.sender, this.presence.currentDirector()) || envelope.kind !== 'snapshot' ||
            !isTableSnapshot(envelope.payload, this.config.rules, this.config.isPosition) ||
            envelope.payload.epoch !== envelope.directorEpoch
        ) {
            return;
        }
        const snapshot = envelope.payload;
        switch (compareSnapshots(this.snapshot, snapshot, this.needsSync)) {
            case 'accept':
                this.acceptSnapshot(snapshot);
                break;
            case 'lost':
                this.end('The original host is gone. Leave and create a new game.');
                break;
            case 'sync':
                this.sync();
                break;
            case 'stale':
                break;
        }
    }

    private acceptSnapshot(snapshot: TableSnapshot<P>): void {
        this.config.diagnostics?.accepted(snapshot.match.revision);
        const recovering = this.needsSync;
        if (shouldResetBoard(this.snapshot, snapshot, recovering)) {
            this.boardGeneration++;
        }
        this.snapshot = snapshot;
        this.needsSync = false;
        this.syncAt = this.dependencies.nowMonotonicMs();
        const seatRefusal = this.commands.confirm(snapshot, recovering);
        if (seatRefusal !== undefined) {
            this.end(`${seatRefusal} Ask the host for a new game.`);
            return;
        }
        this.publish();
    }

    private view(): OnlineView<P> {
        const directorAvailable = !!this.presence.currentDirector();
        this.config.diagnostics?.observeDirector(directorAvailable);
        return computeOnlineView({
            moveError: this.commands.moveError,
            snapshot: this.snapshot,
            boardGeneration: this.boardGeneration,
            principal: this.presence.principal,
            owner: this.presence.owner,
            transportConnected: this.dependencies.connected(),
            directorAvailable,
            connectedToDirector: this.presence.connectedToDirector(),
            seatsReady: this.presence.seatsReady(this.snapshot),
            syncing: this.needsSync,
            waitingForCommand: this.commands.waiting,
            ended: this.ended,
            message: this.message || this.commands.status
        });
    }

    private publish(): void {
        if (!this.controller.signal.aborted) {
            this.config.changed(this.view());
        }
    }

    private end(message: string): void {
        this.ended = true;
        this.message = message;
        this.commands.stop();
        this.publish();
        this.stop();
    }
}

function createDefaultDependencies<P extends TurnState, A>(
    room: Pick<RallarRoomSession, 'roomRef' | 'snapshot'>
): OnlineTable.Dependencies<P, A> {
    return {
        session: () => rallar.session(),
        connected: () => rallar.ws.status().isOpen,
        director: () => rallar.director.status(room.roomRef),
        appoint: (signal) => appointHost(room, signal),
        createGameMatch: (config) => createRallarGameMatch({ ...config, rallar, nowEpochMs: matchClock.nowEpochMs }),
        serverClock: rallar,
        nowMonotonicMs: () => performance.now(),
        newId: () => crypto.randomUUID()
    };
}

async function appointHost(room: Pick<RallarRoomSession, 'roomRef' | 'snapshot'>, signal: AbortSignal) {
    const session = rallar.session();
    if (!session?.guestRoom) {
        return rallar.director.appoint(room.roomRef, { signal, heartbeatTtlMs: 10_000 });
    }
    const seat = { principalId: session.clientId, sessionId: session.sessionId };
    const succession = new RoomDirectorSuccessionRuntime({
        rooms: rallar.rooms,
        session: room,
        seat,
        policy: PLAYER_HOSTED_ROOM_DIRECTOR_POLICY,
        compareDeadline: (deadline) => rallar.compareDeadline(deadline),
        appointed: () => {}
    });
    const result = await succession.appoint(seat, signal);
    if (result.left) {
        throw new Error(result.left.reason);
    }
    await rallar.rooms.session(room.roomRef).refresh({ signal });
    return rallar.director.status(room.roomRef);
}
