import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';

import { toAuthSessionKey } from '../../auth/to-auth-session-key.ts';
import type { ApiMiddleware } from '../../rallar-connection-facade.ts';
import type { RallarWsLifecycleKind } from '../../rallar-realtime-facade.ts';
import type { RallarUnsubscribe } from '../../rallar-shared-contracts.ts';
import type { RallarConnectionEnd } from '../../session/rallar-lifecycle-coordinator.ts';
import type { RallarRoomPresenceRestoreEvent } from '../rallar-room-contracts.ts';
import type { GroupRef, GroupSnapshot } from '../room-group-state-translation.ts';
import { captureRoomSession } from '../room-session-fence.ts';
import { EnteredRoomRestore } from './entered-room-restore.ts';
import { isActiveMember, needsPresenceRestore } from './presence-reconnect.ts';

export namespace EnteredRoomRecovery {
    export interface Input extends Omit<EnteredRoomRestore.Input, 'socket' | 'isEntered' | 'publish'> {
        /** The rooms a change may leave without naming them: the default one and the one it goes from. */
        readonly leaving: () => readonly GroupRef[];
        readonly entered: () => readonly GroupRef[];
        readonly departEveryRoom: () => void;
        readonly findSnapshot: (room: GroupRef) => GroupSnapshot | undefined;
    }
}

/**
 * Restores this page's presence in every room it entered when its socket is replaced or its presence expires. Each room
 * has its own restore, so one that fails or stalls holds up no other.
 */
export class EnteredRoomRecovery {
    private readonly input: EnteredRoomRecovery.Input;
    private readonly notifications = new SynchronousNotifications<RallarRoomPresenceRestoreEvent>((error) => {
        console.error('Error notifying Rallar room presence restore listener', error);
    });
    /** Keyed by the entry itself: entering the room again is another entry with another restore. */
    private readonly restores = new Map<GroupRef, EnteredRoomRestore>();
    private epoch = 0;
    private open = false;
    /** The group ids each running room change may leave or enter; their restores wait for it. */
    private readonly changes = new Set<ReadonlySet<string>>();

    constructor(input: EnteredRoomRecovery.Input) {
        this.input = input;
    }

    onRestore(listener: (event: RallarRoomPresenceRestoreEvent) => void): RallarUnsubscribe {
        const subscription = this.notifications.subscribe(listener);
        return () => subscription.unsubscribe();
    }

    /** Forgets rooms that no longer list this member, so a later membership there is not entered for the player. */
    observeRooms(session: ApiMiddleware['session']): void {
        for (const room of this.input.entered()) {
            const snapshot = this.input.findSnapshot(room);
            if (snapshot && !isActiveMember(snapshot, session)) {
                this.input.depart(room);
            }
        }
    }

    observePresence(context: ApiMiddleware): void {
        const window = context.serverTime.readWindow().right;
        if (!this.open || !window) {
            return;
        }
        const session = this.input.requireSession();
        const connectionGenerationId = context.middleware.ownWsConnectionGeneration.readKnown();
        for (const room of this.input.entered()) {
            const snapshot = this.input.findSnapshot(room);
            if (
                !this.isChanging(room) && needsPresenceRestore({
                    room,
                    session,
                    snapshot,
                    nowEpochMs: window.latestEpochMs,
                    connectionGenerationId
                })
            ) {
                this.restoreOf(room).observeAbsent();
            }
        }
    }

    onSocket(kind: RallarWsLifecycleKind): void {
        if (kind === 'close') {
            this.endSocket();
            this.requestAll();
        }
        if (kind === 'open' || kind === 'connected') {
            this.open = true;
            this.resumeAll();
        }
    }

    /**
     * A page that lost its connection, by its server clock's end or by giving up reconnecting, did not choose to go, so
     * its rooms wait for its next connection. A page that hides ends its clock too; `leaveEveryRoom` hears that first.
     */
    onConnectionEnd(end: RallarConnectionEnd): void {
        switch (end.kind) {
            case 'disconnect':
            case 'connection-replaced':
                this.leaveEveryRoom();
                return;
            case 'server-clock-ended':
            case 'reconnect-exhausted':
                this.endSocket();
                this.requestAll();
                return;
            default:
                end satisfies never;
        }
    }

    /** The page is out of its rooms until it enters one again: it disconnected, was hidden (D1165) or was replaced. */
    leaveEveryRoom(): void {
        this.endSocket();
        this.input.departEveryRoom();
    }

    /**
     * Runs a change that enters or leaves the named groups. It waits only for the restores of those rooms and of the
     * ones a change may leave unnamed, so a room that is slow to answer delays no other room's change.
     */
    async changeRoom<T>(groupIds: readonly string[], operation: () => Promise<T>): Promise<T> {
        const change = new Set([...groupIds, ...this.input.leaving().map((room) => room.groupId)]);
        this.changes.add(change);
        const epoch = this.epoch;
        try {
            await this.settleIssuedPresence(change);
            return await operation();
        }
        finally {
            this.changes.delete(change);
            if (epoch !== this.epoch) {
                this.requestUnasked();
            }
            this.resumeAll();
        }
    }

    /** Finishes every issued presence write of the changed rooms before a departure reads the old generation. */
    private async settleIssuedPresence(change: ReadonlySet<string>): Promise<void> {
        const fence = captureRoomSession(this.input.requireSession, undefined);
        const owner = toAuthSessionKey(fence.session);
        const changed = [...this.restores].flatMap(([room, restore]) => change.has(room.groupId) ? [restore] : []);
        const pending = changed.flatMap((restore) => restore.readPending(owner) ?? []);
        if (pending.length > 0) {
            await Promise.all(pending);
            fence.assertCurrent();
        }
        await Promise.all(changed.map(async (restore) => await restore.confirmUnresolved()));
    }

    private isChanging(room: GroupRef): boolean {
        return [...this.changes].some((change) => change.has(room.groupId));
    }

    /** A room the operation entered over a socket that closed meanwhile was not on the list when that socket closed. */
    private requestUnasked(): void {
        this.input.entered()
            .filter((room) => !this.restores.has(room))
            .forEach((room) => this.restoreOf(room).request());
    }

    private endSocket(): void {
        this.open = false;
        this.epoch++;
        this.restores.forEach((restore) => restore.cancel());
        this.restores.clear();
    }

    private requestAll(): void {
        this.input.entered().forEach((room) => this.restoreOf(room).request());
    }

    private resumeAll(): void {
        if (this.restores.size === 0) {
            return;
        }
        const entered = this.input.entered();
        for (const [room, restore] of this.restores) {
            if (entered.includes(room)) {
                restore.resume();
            }
            else {
                restore.cancel();
                this.restores.delete(room);
            }
        }
    }

    private restoreOf(room: GroupRef): EnteredRoomRestore {
        const known = this.restores.get(room);
        if (known) {
            return known;
        }
        const restore = new EnteredRoomRestore(room, {
            ...this.input,
            socket: () => ({ epoch: this.epoch, ready: this.open && !this.isChanging(room) }),
            isEntered: () => this.input.entered().includes(room),
            publish: (event) => this.notifications.capture([event]).publish()
        });
        this.restores.set(room, restore);
        return restore;
    }
}
