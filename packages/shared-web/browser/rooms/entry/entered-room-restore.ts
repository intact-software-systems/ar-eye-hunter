import { toStateScope } from '@shared/api/api-type-utils.ts';
import { Command } from '@shared/cache/Command.ts';
import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';
import {
    readBrowserServerExpiryEpochMs
} from '../../connection/server-clock/browser-server-clock-session.ts';
import { readGroupPresenceCreationEpochMs } from '../../session/group-presence-policy.ts';

import { isRetryableApiViewFailure } from '../../api/read-api-view.ts';
import { toAuthSessionKey } from '../../auth/to-auth-session-key.ts';
import type { ApiMiddleware } from '../../rallar-connection-facade.ts';
import { readStateGroupSnapshot } from '../../state-read/point-read.ts';
import { acceptEndedRoomSnapshot } from '../../state-read/reconciliation.ts';
import type { CreateBrowserRallarRoomsInput } from '../browser-rallar-rooms.ts';
import type { RallarRoomPresenceRestoreEvent } from '../rallar-room-contracts.ts';
import {
    toRoomPresenceLeaseExpiresAtEpochMs,
    type GroupRef,
    type GroupSnapshot
} from '../room-group-state-translation.ts';
import { createStateGroupPresenceCommand } from '../room-group-state-workflows.ts';
import { captureRoomSession } from '../room-session-fence.ts';
import {
    isActiveMember,
    isConfirmedPresence,
    isRoomRefusal,
    needsPresenceRestore,
    readRestoreSnapshot,
    RestoredPresenceExpiredError,
    sendPresenceReconnect,
    toRefusedRoom,
    type PresenceReconnect,
    type PresenceRestore
} from './presence-reconnect.ts';
import { RoomCheckRetries } from './room-check-retries.ts';

export namespace EnteredRoomRestore {
    /** The page's socket as a restore sees it: not ready while closed or while a room change runs. */
    export interface Socket {
        readonly epoch: number;
        readonly ready: boolean;
    }

    export interface Input
        extends
            Pick<
                CreateBrowserRallarRoomsInput,
                'requireSession' | 'connect' | 'readPublicationKey' | 'acceptSnapshots'
            > {
        readonly timers: Timers;
        readonly newPresenceGenerationId: () => string;
        readonly socket: () => Socket;
        readonly isEntered: () => boolean;
        readonly depart: (room: GroupRef) => void;
        readonly refuse: (room: GroupRef) => void;
        readonly publish: (event: RallarRoomPresenceRestoreEvent) => void;
    }
}

/** Why the room is read: to bring the page back into it, or only to learn whether the player still has it. */
type RoomReadPurpose = 'return' | 'check';

/** The player no longer has the room. The snapshot is the one that says so; a refused read brings none. */
interface EndedRoom {
    readonly snapshot: GroupSnapshot | undefined;
}

/** Restores this page's presence in one entered room, over one socket, and checks that the player still has the room. */
export class EnteredRoomRestore {
    private readonly input: EnteredRoomRestore.Input;
    private readonly room: GroupRef;
    private readonly epoch: number;
    private readonly retries = new FailureBackoff({ baseMs: 1_000, maxMs: 30_000 });
    private readonly checkRetries = new RoomCheckRetries();
    /** What the next read is for. */
    private asked: RoomReadPurpose | undefined;
    private pending?: { owner: string; purpose: RoomReadPurpose; settled: Promise<void>; };
    private cancelRetry?: () => void;
    // A lost PUT receipt is not evidence that presence was never committed.
    private unconfirmed?: PresenceReconnect;

    constructor(room: GroupRef, input: EnteredRoomRestore.Input) {
        this.room = room;
        this.input = input;
        this.epoch = input.socket().epoch;
    }

    /**
     * The page keeps observing its presence missing: a running return answers that, and one that failed waits out its
     * backoff before the next. A check does not, so the return follows it or takes over its retry.
     */
    observeAbsent(): void {
        const waitsForBackoff = !this.cancelRetry &&
            this.retries.getRetryAtMs(this.input.timers.nowMs()) !== undefined;
        if (this.pending?.purpose !== 'return' && !waitsForBackoff) {
            this.request();
        }
    }

    /** Asks for a restore, which starts once the socket is ready. */
    request(): void {
        this.ask('return');
        this.resume();
    }

    /** Asks for a read that writes nothing. The listeners hear of it only when the player no longer has the room. */
    checkAccess(): void {
        this.ask('check');
        this.resume();
    }

    resume(): void {
        const socket = this.input.socket();
        const purpose = this.asked;
        if (
            !purpose || !socket.ready || socket.epoch !== this.epoch || this.pending || this.cancelRetry ||
            !this.input.isEntered()
        ) {
            return;
        }
        this.asked = undefined;
        const owner = toAuthSessionKey(this.input.requireSession());
        const read = purpose === 'return' ? this.restore() : this.check();
        const settled: Promise<void> = read.then(
            (outcome) => this.settleRead(outcome),
            (error) => this.readFailed(purpose, toError(error))
        ).finally(() => {
            this.pending = undefined;
            this.resume();
        });
        this.pending = { owner, purpose, settled };
    }

    cancel(): void {
        this.cancelRetry?.();
        this.cancelRetry = undefined;
        this.asked = undefined;
        this.unconfirmed = undefined;
    }

    /** The return this session has in flight, if any; it settles without rejecting. A check writes no presence. */
    readPendingReturn(owner: string): Promise<void> | undefined {
        return this.pending?.purpose === 'return' && this.pending.owner === owner ? this.pending.settled : undefined;
    }

    /** Resolves a write whose reply was lost, so a departure names the presence generation the server holds. */
    async confirmUnresolved(): Promise<void> {
        this.discardObsoletePresence();
        if (this.unconfirmed) {
            await this.confirmPresence(this.unconfirmed).catch((error) => {
                // A refused write committed nothing, which resolves it too.
                if (!isRoomRefusal(toError(error))) {
                    throw error;
                }
            });
        }
    }

    /** A return answers a check too, so a check never takes the place of one. */
    private ask(purpose: RoomReadPurpose): void {
        if (this.asked !== 'return') {
            this.asked = purpose;
        }
    }

    private settleRead(outcome: 'restored' | 'kept' | EndedRoom): void {
        this.retries.recordSuccess();
        this.checkRetries.recordSuccess();
        if (outcome === 'kept') {
            return;
        }
        if (outcome === 'restored') {
            this.input.publish({ roomRef: { ...this.room }, status: 'restored', error: undefined });
            return;
        }
        if (outcome.snapshot) {
            acceptEndedRoomSnapshot(outcome.snapshot);
        }
        this.input.depart(this.room);
        this.input.publish({ roomRef: { ...this.room }, status: 'ended', error: undefined });
    }

    /** A failure that may pass keeps the room asked for, for a backoff retry on the same socket. */
    private readFailed(purpose: RoomReadPurpose, error: Error): void {
        if (!this.isCurrent()) {
            return;
        }
        const nowMs = this.input.timers.nowMs();
        const retryAtMs = this.retries.recordFailure(nowMs);
        const isRetried = purpose === 'check'
            ? this.checkRetries.recordFailure(error)
            : isRetryableApiViewFailure(error);
        if (isRetried) {
            this.ask(purpose);
            this.cancelRetry = this.input.timers.schedule(() => {
                this.cancelRetry = undefined;
                this.resume();
            }, retryAtMs - nowMs);
        }
        if (purpose === 'check') {
            console.warn('Room access check failed', error);
            return;
        }
        console.warn('Room presence restore failed', error);
        if (isRoomRefusal(error)) {
            this.input.refuse(this.room);
        }
        this.input.publish({ roomRef: { ...this.room }, status: isRetried ? 'retrying' : 'failed', error });
    }

    /**
     * Leaves the page's presence in a room it keeps as it is: the page may be absent here because it asked to be. A
     * room that is gone while a change of it runs may be gone because of that change, so the check runs again after it.
     */
    private async check(): Promise<'kept' | EndedRoom> {
        const restore = await this.beginRead();
        const read = await readRestoreSnapshot(restore, () => this.assertCurrent(restore));
        if (read && isActiveMember(read.snapshot, restore.fence.session)) {
            return 'kept';
        }
        if (!this.input.socket().ready) {
            this.ask('check');
            return 'kept';
        }
        return { snapshot: read?.snapshot };
    }

    private async restore(): Promise<'restored' | EndedRoom> {
        const restore = await this.beginRead();
        this.discardObsoletePresence();
        if (this.unconfirmed) {
            return await this.confirmPresence(this.unconfirmed);
        }
        const read = await readRestoreSnapshot(restore, () => this.assertCurrent(restore));
        if (!read || !isActiveMember(read.snapshot, restore.fence.session)) {
            return { snapshot: read?.snapshot };
        }
        const { connectionGenerationId, snapshot } = read;
        const nowEpochMs = readBrowserServerExpiryEpochMs(restore.context.serverTime);
        const { room, fence: { session } } = restore;
        if (needsPresenceRestore({ room, session, snapshot, nowEpochMs, connectionGenerationId })) {
            return await this.reconnect(restore, connectionGenerationId);
        }
        await this.accept(restore, snapshot);
        return 'restored';
    }

    private async beginRead(): Promise<PresenceRestore> {
        const { room, epoch } = this;
        const fence = captureRoomSession(this.input.requireSession, undefined);
        const context = await this.input.connect();
        const restore: PresenceRestore = { room, scope: toStateScope(room), epoch, fence, context };
        this.assertCurrent(restore);
        return restore;
    }

    private async reconnect(
        restore: PresenceRestore,
        connectionGenerationId: string
    ): Promise<'restored' | EndedRoom> {
        const { room, fence } = restore;
        const generationId = this.input.newPresenceGenerationId();
        const publicationKey = await this.input.readPublicationKey();
        this.assertCurrent(restore);
        const expiresAtEpochMs = toRoomPresenceLeaseExpiresAtEpochMs(
            readGroupPresenceCreationEpochMs(restore.context),
            restore.context.middleware.heartbeat.groupPresence?.leaseMs
        );
        const command = createStateGroupPresenceCommand({
            nowMs: () => readGroupPresenceCreationEpochMs(restore.context),
            groupPresence: restore.context.middleware.heartbeat.groupPresence,
            expiresAtEpochMs,
            groupId: room.groupId,
            scope: restore.scope,
            principalId: fence.session.clientId,
            sessionId: fence.session.sessionId,
            generationId,
            connectionGenerationId,
            publicationKey,
            authSession: fence.session,
            assertCurrent: () => this.assertCurrent(restore),
            policies: {
                command: {
                    maxAttempts: restore.context.middleware.heartbeat.groupPresence ? 1 : 3,
                    timeoutMs: restore.context.middleware.heartbeat.groupPresence?.requestTimeoutMs ?? 15000,
                    shouldRetry: (error) => isRetryableApiViewFailure(toError(error))
                }
            }
        });
        const reconnect: PresenceReconnect = {
            ...restore,
            generationId,
            connectionGenerationId,
            command,
            expiresAtEpochMs
        };
        try {
            await this.sendPresence(reconnect);
            return 'restored';
        }
        catch (error) {
            this.assertCurrent(restore);
            if (error instanceof RestoredPresenceExpiredError || !isRetryableApiViewFailure(toError(error))) {
                throw error;
            }
            this.unconfirmed = reconnect;
            return await this.confirmPresence(reconnect);
        }
    }

    private async sendPresence(reconnect: PresenceReconnect): Promise<void> {
        const confirmed = await sendPresenceReconnect(
            reconnect,
            () => this.assertCurrent(reconnect)
        );
        await this.accept(reconnect, confirmed);
    }

    /** Resolve the original PUT before departure uses the recovered generation. */
    private async confirmPresence(reconnect: PresenceReconnect): Promise<'restored' | EndedRoom> {
        this.assertCurrent(reconnect);
        try {
            const outcome = await this.confirmWrite(reconnect);
            this.assertCurrent(reconnect);
            this.resolveWrite(reconnect);
            return outcome;
        }
        catch (error) {
            if (error instanceof RestoredPresenceExpiredError || isRoomRefusal(toError(error))) {
                this.resolveWrite(reconnect);
            }
            throw error;
        }
    }

    private async confirmWrite(reconnect: PresenceReconnect): Promise<'restored' | EndedRoom> {
        const { room, fence } = reconnect;
        const snapshot = await new Command(
            async (signal) =>
                (await readStateGroupSnapshot(room.groupId, reconnect.scope, { authSession: fence.session, signal }))
                    .snapshot,
            { timeoutMs: reconnect.context.middleware.heartbeat.groupPresence?.requestTimeoutMs ?? 15000 }
        ).run().catch(toRefusedRoom);
        this.assertCurrent(reconnect);
        if (!snapshot || !isActiveMember(snapshot, fence.session)) {
            return { snapshot };
        }
        if (isConfirmedPresence(reconnect, snapshot, readBrowserServerExpiryEpochMs(reconnect.context.serverTime))) {
            await this.accept(reconnect, snapshot);
            return 'restored';
        }
        await this.sendPresence(reconnect);
        return 'restored';
    }

    private resolveWrite(reconnect: PresenceReconnect): void {
        if (this.unconfirmed === reconnect) {
            this.unconfirmed = undefined;
        }
    }

    private async accept(restore: PresenceRestore, snapshot: GroupSnapshot): Promise<void> {
        this.assertCurrent(restore);
        await this.input.acceptSnapshots({
            context: restore.context,
            clients: [],
            groups: [snapshot],
            scope: restore.scope,
            assertCurrent: () => this.assertCurrent(restore)
        });
    }

    private discardObsoletePresence(): void {
        const unresolved = this.unconfirmed;
        if (
            unresolved && (
                !this.isCurrent() ||
                toAuthSessionKey(unresolved.fence.session) !== toAuthSessionKey(this.input.requireSession())
            )
        ) {
            this.unconfirmed = undefined;
        }
    }

    private isCurrent(): boolean {
        return this.input.isEntered() && this.input.socket().epoch === this.epoch;
    }

    private assertCurrent(restore: PresenceRestore): void {
        restore.fence.assertCurrent(restore.context);
        if (!this.isCurrent()) {
            throw new DOMException('Socket or room entry changed', 'AbortError');
        }
    }
}
