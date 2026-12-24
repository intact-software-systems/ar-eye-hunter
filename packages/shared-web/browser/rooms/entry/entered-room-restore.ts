import { toStateScope } from '@shared/api/api-type-utils.ts';
import { Command } from '@shared/cache/Command.ts';
import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { readBrowserServerExpiryEpochMs } from '../../connection/server-clock/browser-server-clock-session.ts';

import { isRetryableApiViewFailure } from '../../api/read-api-view.ts';
import { toAuthSessionKey } from '../../auth/to-auth-session-key.ts';
import type { ApiMiddleware } from '../../rallar-connection-facade.ts';
import { readStateGroupSnapshot } from '../../state-read/point-read.ts';
import type { CreateBrowserRallarRoomsInput } from '../browser-rallar-rooms.ts';
import type { RallarRoomPresenceRestoreEvent } from '../rallar-room-contracts.ts';
import type { GroupRef, GroupSnapshot } from '../room-group-state-translation.ts';
import { captureRoomSession } from '../room-session-fence.ts';
import {
    createPresenceReconnect,
    isActiveMember,
    isConfirmedPresence,
    isRoomRefusal,
    needsPresenceRestore,
    readRestoreSnapshot,
    RestoredPresenceExpiredError,
    sendPresenceReconnect,
    toRefusedRoom,
    type EndedRoom,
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
        /** The page is in the room again, as this snapshot lists it. */
        readonly resumeSelection: (restored: GroupSnapshot) => void;
        readonly depart: (room: GroupRef) => void;
        readonly refuse: (room: GroupRef) => void;
        readonly publish: (event: RallarRoomPresenceRestoreEvent) => void;
    }
}

/** Why the room is read: to bring the page back into it, or only to learn whether the player still has it. */
type RoomReadPurpose = 'return' | 'check';

/** How a return went; one that failed throws. */
type RoomReturn = { readonly status: 'restored'; } | EndedRoom;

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

    private settleRead(outcome: RoomReturn | { readonly status: 'kept'; }): void {
        this.retries.recordSuccess();
        this.checkRetries.recordSuccess();
        if (outcome.status === 'ended') {
            this.input.depart(this.room);
            void this.acceptEnd(outcome);
        }
        if (outcome.status !== 'kept') {
            this.input.publish({ roomRef: { ...this.room }, status: outcome.status, error: undefined });
        }
    }

    /**
     * Shows the room as the server ended it. The page is out of the room by then, so nothing waits for this, a failure
     * changes nothing of the end, and only the session has to be current.
     */
    private async acceptEnd({ restore, snapshot }: EndedRoom): Promise<void> {
        if (!snapshot) {
            return;
        }
        try {
            await this.acceptSnapshot(restore, snapshot, () => restore.fence.assertCurrent(restore.context));
        }
        catch (error) {
            console.warn('Showing an ended room failed', toError(error));
        }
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
     * Leaves the page's presence and the snapshot of a room it keeps as they are: the page may be absent here because it
     * asked to be. A room that is gone while a change of it runs may be gone because of that change, so the check runs again after it.
     */
    private async check(): Promise<{ readonly status: 'kept'; } | EndedRoom> {
        const restore = await this.beginRead();
        const read = await readRestoreSnapshot(restore, () => this.assertCurrent(restore));
        if (read.status === 'ended' && this.input.socket().ready) {
            return read;
        }
        if (read.status === 'ended') {
            this.ask('check');
        }
        return { status: 'kept' };
    }

    private async restore(): Promise<RoomReturn> {
        const restore = await this.beginRead();
        this.discardObsoletePresence();
        if (this.unconfirmed) {
            return await this.confirmPresence(this.unconfirmed);
        }
        const read = await readRestoreSnapshot(restore, () => this.assertCurrent(restore));
        if (read.status === 'ended') {
            return read;
        }
        const { connectionGenerationId, snapshot } = read;
        const nowEpochMs = readBrowserServerExpiryEpochMs(restore.context.serverTime);
        const { room, fence: { session } } = restore;
        if (needsPresenceRestore({ room, session, snapshot, nowEpochMs, connectionGenerationId })) {
            return await this.reconnect(restore, connectionGenerationId);
        }
        await this.accept(restore, snapshot);
        return { status: 'restored' };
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
    ): Promise<RoomReturn> {
        const generationId = this.input.newPresenceGenerationId();
        const publicationKey = await this.input.readPublicationKey();
        const assertCurrent = () => this.assertCurrent(restore);
        assertCurrent();
        const reconnect = createPresenceReconnect(restore, {
            generationId,
            connectionGenerationId,
            publicationKey,
            assertCurrent
        });
        try {
            return await this.sendPresence(reconnect);
        }
        catch (error) {
            this.assertCurrent(restore);
            if (error instanceof RestoredPresenceExpiredError) {
                throw error;
            }
            if (!isRetryableApiViewFailure(toError(error))) {
                throw error;
            }
            this.unconfirmed = reconnect;
            return await this.confirmPresence(reconnect);
        }
    }

    private async sendPresence(reconnect: PresenceReconnect): Promise<RoomReturn> {
        const confirmed = await sendPresenceReconnect(
            reconnect,
            () => this.assertCurrent(reconnect)
        );
        await this.accept(reconnect, confirmed);
        return { status: 'restored' };
    }

    /** Resolve the original PUT before departure uses the recovered generation. */
    private async confirmPresence(reconnect: PresenceReconnect): Promise<RoomReturn> {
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

    private async confirmWrite(reconnect: PresenceReconnect): Promise<RoomReturn> {
        const { room, fence } = reconnect;
        const snapshot = await new Command(
            async (signal) =>
                (await readStateGroupSnapshot(room.groupId, reconnect.scope, { authSession: fence.session, signal }))
                    .snapshot,
            { timeoutMs: reconnect.context.middleware.heartbeat.groupPresence?.requestTimeoutMs ?? 15000 }
        ).run().catch(toRefusedRoom);
        this.assertCurrent(reconnect);
        if (!snapshot || !isActiveMember(snapshot, fence.session)) {
            return { status: 'ended', restore: reconnect, snapshot };
        }
        if (isConfirmedPresence(reconnect, snapshot, readBrowserServerExpiryEpochMs(reconnect.context.serverTime))) {
            await this.accept(reconnect, snapshot);
            return { status: 'restored' };
        }
        return await this.sendPresence(reconnect);
    }

    private resolveWrite(reconnect: PresenceReconnect): void {
        if (this.unconfirmed === reconnect) {
            this.unconfirmed = undefined;
        }
    }

    private async accept(restore: PresenceRestore, snapshot: GroupSnapshot): Promise<void> {
        this.assertCurrent(restore);
        this.input.resumeSelection(snapshot);
        await this.acceptSnapshot(restore, snapshot, () => this.assertCurrent(restore));
    }

    private async acceptSnapshot(
        { context, scope }: PresenceRestore,
        snapshot: GroupSnapshot,
        assertCurrent: () => void
    ): Promise<void> {
        await this.input.acceptSnapshots({ context, clients: [], groups: [snapshot], scope, assertCurrent });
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
