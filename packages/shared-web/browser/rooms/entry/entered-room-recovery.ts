import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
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
        readonly selected: () => GroupRef | undefined;
        readonly entered: () => readonly GroupRef[];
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
    private changing = 0;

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
        if (!this.open || this.changing || !window) {
            return;
        }
        const session = this.input.requireSession();
        const connectionGenerationId = context.middleware.ownWsConnectionGeneration.readKnown();
        for (const room of this.input.entered()) {
            const snapshot = this.input.findSnapshot(room);
            if (
                needsPresenceRestore({
                    room,
                    session,
                    snapshot,
                    nowEpochMs: window.latestEpochMs,
                    connectionGenerationId
                })
            ) {
                this.restoreOf(room).request();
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
     * A page whose server clock ran out in an outage did not choose to go, so its rooms wait for its next connection.
     * Any other end is a departure from every room. A page that hides ends its clock too: `pageSuspended` hears that.
     */
    onConnectionEnd(end: RallarConnectionEnd): void {
        this.endSocket();
        if (end.kind === 'server-clock-ended') {
            this.requestAll();
        }
        else {
            this.forgetRooms();
        }
    }

    /** A hidden, frozen or left page is out of its rooms until the application enters one again (D1165). */
    pageSuspended(): void {
        this.endSocket();
        this.forgetRooms();
    }

    async changeRoom<T>(operation: () => Promise<T>): Promise<T> {
        this.changing++;
        const epoch = this.epoch;
        try {
            await this.settleIssuedPresence();
            return await operation();
        }
        finally {
            this.changing--;
            if (epoch !== this.epoch) {
                // The operation may have entered a room over the socket that closed meanwhile.
                this.requestAll();
            }
            this.resumeAll();
        }
    }

    /** Finishes every issued presence write before the departure reads the old generation. */
    private async settleIssuedPresence(): Promise<void> {
        const fence = captureRoomSession(this.input.requireSession, undefined);
        const owner = toAuthSessionKey(fence.session);
        const pending = [...this.restores.values()].flatMap((restore) => restore.readPending(owner) ?? []);
        if (pending.length > 0) {
            await Promise.all(pending);
            fence.assertCurrent();
        }
        const selected = this.input.selected();
        for (const [room, restore] of this.restores) {
            // Only the selected room's departure must name its generation; another room's failure stays its own.
            if (selected && isSameGroupRef(room, selected)) {
                await restore.confirmUnresolved();
            }
        }
    }

    private endSocket(): void {
        this.open = false;
        this.epoch++;
        this.restores.forEach((restore) => restore.cancel());
        this.restores.clear();
    }

    private forgetRooms(): void {
        this.input.entered().forEach((room) => this.input.depart(room));
    }

    private requestAll(): void {
        this.input.entered().forEach((room) => this.restoreOf(room).request());
    }

    private resumeAll(): void {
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
            socket: () => ({ epoch: this.epoch, ready: this.open && this.changing === 0 }),
            isEntered: () => this.input.entered().includes(room),
            publish: (event) => this.notifications.capture([event]).publish()
        });
        this.restores.set(room, restore);
        return restore;
    }
}
