import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { isGroupActive } from '@shared/api/group-client-views.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { Command, type CommandOptions } from '@shared/cache/Command.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { readBrowserServerExpiryEpochMs } from '../../connection/server-clock/browser-server-clock-session.ts';

import { ApiHttpError } from '../../api/http-error.ts';
import { isRetryableApiViewFailure } from '../../api/read-api-view.ts';
import type { ApiMiddleware } from '../../rallar-connection-facade.ts';
import { readGroupPresenceCreationEpochMs } from '../../session/group-presence-policy.ts';
import { readStateGroupSnapshot } from '../../state-read/point-read.ts';
import { requireOwnWsConnectionGenerationId } from '../require-own-ws-connection-generation-id.ts';
import {
    toRoomPresenceLeaseExpiresAtEpochMs,
    type GroupRef,
    type GroupSnapshot
} from '../room-group-state-translation.ts';
import {
    createStateGroupPresenceCommand,
    type ConnectStateGroupPresenceInput,
    type StateGroupWorkflowValue
} from '../room-group-state-workflows.ts';
import { readSummarisedRoomPresence } from '../room-presence.ts';
import type { RoomSessionFence } from '../room-session-fence.ts';

/** One restore attempt is owned by the room entry, its socket epoch and its session. */
export interface PresenceRestore {
    readonly room: GroupRef;
    readonly scope: StateScope;
    readonly epoch: number;
    readonly fence: RoomSessionFence;
    readonly context: ApiMiddleware;
}

export interface PresenceReconnect extends PresenceRestore {
    readonly expiresAtEpochMs: number;
    readonly generationId: string;
    readonly connectionGenerationId: string;
    readonly command: Command<StateGroupWorkflowValue>;
}

interface NewPresence {
    readonly generationId: string;
    readonly connectionGenerationId: string;
    readonly publicationKey: ConnectStateGroupPresenceInput['publicationKey'];
    readonly assertCurrent: () => void;
}

interface ObservedRoomPresence {
    readonly connectionGenerationId: string | undefined;
    readonly room: GroupRef;
    readonly session: AuthSession;
    readonly snapshot: GroupSnapshot | undefined;
    readonly nowEpochMs: number;
}

interface RestoreSnapshot {
    readonly status: 'listed';
    readonly connectionGenerationId: string;
    readonly snapshot: GroupSnapshot;
}

/** The player no longer has the room. The snapshot is the one that says so; a refused read brings none. */
export interface EndedRoom {
    readonly status: 'ended';
    readonly restore: PresenceRestore;
    readonly snapshot: GroupSnapshot | undefined;
}

/** The previous immutable request has resolved, but a new lease is needed before arrival. */
export class RestoredPresenceExpiredError extends TypeError {}

/** Ended when the room is gone, or no longer lists the player as an active member. */
export async function readRestoreSnapshot(
    restore: PresenceRestore,
    assertCurrent: () => void
): Promise<RestoreSnapshot | EndedRoom> {
    const read = await new Command<RestoreSnapshot>(async (signal) => {
        assertCurrent();
        const connectionGenerationId = await requireOwnWsConnectionGenerationId(restore.context, signal);
        assertCurrent();
        const { snapshot } = await readStateGroupSnapshot(restore.room.groupId, restore.scope, {
            authSession: restore.fence.session,
            signal
        });
        return { status: 'listed', connectionGenerationId, snapshot };
    }, toPresenceRequestPolicy(restore.context))
        .run()
        .catch(toRefusedRoom);
    assertCurrent();
    return read && isActiveMember(read.snapshot, restore.fence.session)
        ? read
        : { status: 'ended', restore, snapshot: read?.snapshot };
}

/** A page that renews its presence at a configured pace retries at that pace instead of within one request. */
function toPresenceRequestPolicy(
    { middleware: { heartbeat } }: ApiMiddleware
): Pick<CommandOptions<GroupSnapshot>, 'maxAttempts' | 'timeoutMs' | 'shouldRetry'> {
    return {
        maxAttempts: heartbeat.groupPresence ? 1 : 3,
        timeoutMs: heartbeat.groupPresence?.requestTimeoutMs ?? 15000,
        shouldRetry: (error) => isRetryableApiViewFailure(toError(error))
    };
}

/** The server refused the request for this member, or has no such room; asking again on this socket changes nothing. */
export function isRoomRefusal(error: Error): boolean {
    return error instanceof ApiHttpError && (error.status === 403 || error.status === 404);
}

/** The server does not accept the session, which asking again with it does not change. */
export function isSessionRejection(error: Error): boolean {
    return error instanceof ApiHttpError && error.status === 401;
}

/** A refused read means the server no longer shows the room to this member. A refused write does not. */
export function toRefusedRoom(error: Error): undefined {
    if (isRoomRefusal(error)) {
        return undefined;
    }
    throw error;
}

/** One request and one lease, which every retry of it repeats. */
export function createPresenceReconnect(restore: PresenceRestore, presence: NewPresence): PresenceReconnect {
    const { room, scope, fence: { session }, context } = restore;
    const { generationId, connectionGenerationId, publicationKey, assertCurrent } = presence;
    const { groupPresence } = context.middleware.heartbeat;
    const nowMs = () => readGroupPresenceCreationEpochMs(context);
    const expiresAtEpochMs = toRoomPresenceLeaseExpiresAtEpochMs(nowMs(), groupPresence?.leaseMs);
    const command = createStateGroupPresenceCommand({
        nowMs,
        groupPresence,
        expiresAtEpochMs,
        groupId: room.groupId,
        scope,
        principalId: session.clientId,
        sessionId: session.sessionId,
        generationId,
        connectionGenerationId,
        publicationKey,
        authSession: session,
        assertCurrent,
        policies: { command: toPresenceRequestPolicy(context) }
    });
    return { ...restore, generationId, connectionGenerationId, command, expiresAtEpochMs };
}

export async function sendPresenceReconnect(
    reconnect: PresenceReconnect,
    assertCurrent: () => void
): Promise<GroupSnapshot> {
    const result = await reconnect.command.run().catch((error) => {
        if (
            error instanceof ApiHttpError && error.status === 400 &&
            reconnect.expiresAtEpochMs <= readBrowserServerExpiryEpochMs(reconnect.context.serverTime)
        ) {
            throw new RestoredPresenceExpiredError('Expired presence request was definitively rejected.');
        }
        throw error;
    });
    assertCurrent();
    if (!result || !isSameGroupRef(reconnect.room, result.group)) {
        throw new Error('The room did not confirm presence on the replacement socket.');
    }
    if (reconnect.expiresAtEpochMs <= readBrowserServerExpiryEpochMs(reconnect.context.serverTime)) {
        throw new RestoredPresenceExpiredError('Presence request resolved after its lease expired.');
    }
    return await readSummarisedRoomPresence({
        snapshot: result,
        fence: { session: reconnect.fence.session, assertCurrent },
        context: reconnect.context,
        options: { timeoutMs: reconnect.context.middleware.heartbeat.groupPresence?.requestTimeoutMs ?? 15000 },
        isSummarised: (snapshot) =>
            isConfirmedPresence(reconnect, snapshot, readBrowserServerExpiryEpochMs(reconnect.context.serverTime))
    });
}

export function needsPresenceRestore(
    { room, session, snapshot, nowEpochMs, connectionGenerationId }: ObservedRoomPresence
): boolean {
    if (!snapshot) {
        return true;
    }
    if (!isSameGroupRef(room, snapshot.group) || !isActiveMember(snapshot, session)) {
        return false;
    }
    return !snapshot.activeSessions.some((row) =>
        row.principalId === session.clientId && row.sessionId === session.sessionId &&
        row.connectionGenerationId === connectionGenerationId && row.expiresAtEpochMs > nowEpochMs
    );
}

export function isActiveMember(snapshot: GroupSnapshot, session: AuthSession): boolean {
    return isGroupActive(snapshot) &&
        snapshot.members.some((member) => member.principalId === session.clientId && member.status === 'active');
}

export function isConfirmedPresence(
    reconnect: PresenceReconnect,
    snapshot: GroupSnapshot,
    nowEpochMs: number
): boolean {
    const { session } = reconnect.fence;
    return isSameGroupRef(reconnect.room, snapshot.group) &&
        snapshot.activeSessions.some((row) =>
            row.principalId === session.clientId && row.sessionId === session.sessionId &&
            row.generationId === reconnect.generationId &&
            row.connectionGenerationId === reconnect.connectionGenerationId && row.expiresAtEpochMs > nowEpochMs
        );
}
