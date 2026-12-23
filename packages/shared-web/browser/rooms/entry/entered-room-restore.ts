import { toStateScope } from '@shared/api/api-type-utils.ts';
import { Command } from '@shared/cache/Command.ts';
import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';
import {
    readBrowserServerExpiryEpochMs
} from '../../connection/server-clock/browser-server-clock-session.ts';
import { readGroupPresenceCreationEpochMs } from '../../session/group-presence-policy.ts';

import { ApiHttpError } from '../../api/http-error.ts';
import { isRetryableApiViewFailure } from '../../api/read-api-view.ts';
import { toAuthSessionKey } from '../../auth/to-auth-session-key.ts';
import type { ApiMiddleware } from '../../rallar-connection-facade.ts';
import { readStateGroupSnapshot } from '../../state-read/point-read.ts';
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
    readRestoreSnapshot,
    RestoredPresenceExpiredError,
    sendPresenceReconnect,
    toRefusedRoom,
    type PresenceReconnect,
    type PresenceRestore
} from './presence-reconnect.ts';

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

/** Restores this page's presence in one entered room, over one socket. */
export class EnteredRoomRestore {
    private readonly input: EnteredRoomRestore.Input;
    private readonly room: GroupRef;
    private readonly epoch: number;
    private readonly retries = new FailureBackoff({ baseMs: 1_000, maxMs: 30_000 });
    private requested = false;
    private pending?: { owner: string; settled: Promise<void>; };
    private cancelRetry?: () => void;
    // A lost PUT receipt is not evidence that presence was never committed.
    private unconfirmed?: PresenceReconnect;

    constructor(room: GroupRef, input: EnteredRoomRestore.Input) {
        this.room = room;
        this.input = input;
        this.epoch = input.socket().epoch;
    }

    /**
     * The page keeps observing its presence missing: a running restore answers that, and one that failed waits out its
     * backoff before the next.
     */
    observeAbsent(): void {
        if (!this.pending && this.retries.getRetryAtMs(this.input.timers.nowMs()) === undefined) {
            this.request();
        }
    }

    /** Asks for a restore, which starts once the socket is ready. */
    request(): void {
        this.requested = true;
        this.resume();
    }

    resume(): void {
        const socket = this.input.socket();
        if (
            !this.requested || !socket.ready || socket.epoch !== this.epoch || this.pending || this.cancelRetry ||
            !this.input.isEntered()
        ) {
            return;
        }
        this.requested = false;
        const owner = toAuthSessionKey(this.input.requireSession());
        const settled: Promise<void> = this.restore().then(
            (outcome) => this.settleRestore(outcome),
            (error) => this.restoreFailed(toError(error))
        ).finally(() => {
            this.pending = undefined;
            this.resume();
        });
        this.pending = { owner, settled };
    }

    cancel(): void {
        this.cancelRetry?.();
        this.cancelRetry = undefined;
        this.requested = false;
        this.unconfirmed = undefined;
    }

    /** The attempt this session has in flight, if any; it settles without rejecting. */
    readPending(owner: string): Promise<void> | undefined {
        return this.pending?.owner === owner ? this.pending.settled : undefined;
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

    private settleRestore(outcome: 'restored' | 'ended'): void {
        this.retries.recordSuccess();
        if (outcome === 'ended') {
            this.input.depart(this.room);
        }
        this.publish(outcome, undefined);
    }

    /** A transient failure keeps the room requested for a backoff retry on the same socket. */
    private restoreFailed(error: Error): void {
        if (!this.isCurrent()) {
            return;
        }
        console.warn('Room presence restore failed', error);
        const nowMs = this.input.timers.nowMs();
        const retryAtMs = this.retries.recordFailure(nowMs);
        if (!isRetryableApiViewFailure(error)) {
            if (error instanceof ApiHttpError) {
                this.input.refuse(this.room);
            }
            this.publish('failed', error);
            return;
        }
        this.requested = true;
        this.cancelRetry = this.input.timers.schedule(() => {
            this.cancelRetry = undefined;
            this.resume();
        }, retryAtMs - nowMs);
        this.publish('retrying', error);
    }

    private publish(status: RallarRoomPresenceRestoreEvent['status'], error: Error | undefined): void {
        this.input.publish({ roomRef: { ...this.room }, status, error });
    }

    private async restore(): Promise<'restored' | 'ended'> {
        const { room, epoch } = this;
        const fence = captureRoomSession(this.input.requireSession, undefined);
        const context = await this.input.connect();
        const restore: PresenceRestore = { room, scope: toStateScope(room), epoch, fence, context };
        this.assertCurrent(restore);
        this.discardObsoletePresence();
        if (this.unconfirmed) {
            return await this.confirmPresence(this.unconfirmed);
        }
        const read = await readRestoreSnapshot(restore, () => this.assertCurrent(restore));
        this.assertCurrent(restore);
        if (!read || !isActiveMember(read.snapshot, fence.session)) {
            return 'ended';
        }
        const { connectionGenerationId, snapshot } = read;
        const latestEpochMs = readBrowserServerExpiryEpochMs(restore.context.serverTime);
        if (
            snapshot.activeSessions.some((row) =>
                row.sessionId === fence.session.sessionId &&
                row.principalId === fence.session.clientId && row.connectionGenerationId === connectionGenerationId &&
                row.expiresAtEpochMs > latestEpochMs
            )
        ) {
            await this.accept(restore, snapshot);
            return 'restored';
        }
        return await this.reconnect(restore, connectionGenerationId);
    }

    private async reconnect(
        restore: PresenceRestore,
        connectionGenerationId: string
    ): Promise<'restored' | 'ended'> {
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

    private async sendPresence(reconnect: PresenceReconnect): Promise<void> {
        const confirmed = await sendPresenceReconnect(
            reconnect,
            () => this.assertCurrent(reconnect)
        );
        await this.accept(reconnect, confirmed);
    }

    /** Resolve the original PUT before departure uses the recovered generation. */
    private async confirmPresence(reconnect: PresenceReconnect): Promise<'restored' | 'ended'> {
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

    private async confirmWrite(reconnect: PresenceReconnect): Promise<'restored' | 'ended'> {
        const { room, fence } = reconnect;
        const snapshot = await new Command(
            async (signal) =>
                (await readStateGroupSnapshot(room.groupId, reconnect.scope, { authSession: fence.session, signal }))
                    .snapshot,
            { timeoutMs: reconnect.context.middleware.heartbeat.groupPresence?.requestTimeoutMs ?? 15000 }
        ).run().catch(toRefusedRoom);
        this.assertCurrent(reconnect);
        if (!snapshot) {
            return 'ended';
        }
        if (isConfirmedPresence(reconnect, snapshot, readBrowserServerExpiryEpochMs(reconnect.context.serverTime))) {
            await this.accept(reconnect, snapshot);
            return 'restored';
        }
        if (!isActiveMember(snapshot, fence.session)) {
            return 'ended';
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
