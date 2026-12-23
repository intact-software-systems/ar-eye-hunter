import { expect } from 'vitest';

import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';

import { putAuthorisedWsTestTicket } from '../../../rallar-system/client-state/authorised-ws-test-ticket.ts';
import type { LostHolderInstance, LostHolderRun } from './lost-ws-connection-holder-cluster.ts';
import { unwrapAppInboxResult } from './postgres-group-app-inbox-mutation.ts';
import { seedGroup, toPresenceConnectCommand } from './postgres-group-formation-fixture.ts';
import { toPostgresRunAuthSession } from './to-postgres-run-auth-session.ts';

export const ROOM_IDS = ['room-1', 'room-2'] as const;

/** One socket generation of one login, as the holder that accepted it records it. */
export interface HeldSocket {
    readonly authSession: IssuedAuthSession;
    readonly generationId: string;
    readonly connectedAtEpochMs: number;
    /** The inbox row number of its ticket's issue: a reconnected session's is the greater. */
    readonly ticketGenerationVersion: number;
}

/** Each browser joins its rooms after its socket opened. */
const PRESENCE_AFTER_SOCKET_MS = 50;
const PRESENCE_LEASE_MS = 30 * 60 * 1_000;
const CONNECT_BATCH_SIZE = 25;

export function toHeldSockets(run: LostHolderRun, name: string, count: number): readonly HeldSocket[] {
    return Array.from({ length: count }, (_unused, index) => toHeldSocket(run, `${name}-${index}`));
}

/** A principal's one login and its first socket, opened when the run began. */
export function toHeldSocket(run: LostHolderRun, principalId: string): HeldSocket {
    return {
        authSession: toPostgresRunAuthSession(principalId, run.runId, run.atEpochMs),
        generationId: `${principalId}-generation-1`,
        connectedAtEpochMs: run.atEpochMs,
        ticketGenerationVersion: 1
    };
}

/** The same login's next socket, opened at the given instant. */
export function toReconnectedSocket(socket: HeldSocket, connectedAtEpochMs: number): HeldSocket {
    return {
        ...socket,
        generationId: socket.generationId.replace(/-1$/, '-2'),
        connectedAtEpochMs,
        ticketGenerationVersion: socket.ticketGenerationVersion + 1
    };
}

export async function seedRooms(run: LostHolderRun, sockets: readonly HeldSocket[]): Promise<void> {
    for (const groupId of ROOM_IDS) {
        await seedGroup({
            sql: run.setupSql,
            groupRef: { ...run.scope, groupId },
            maxMembers: null,
            activeMemberIds: sockets.map((socket) => socket.authSession.clientId),
            atEpochMs: run.atEpochMs,
            requestIdFor: (semanticId) => run.requestIdFor(`${groupId}-${semanticId}`)
        });
    }
}

/** Each socket's connect through the instance, then its presence in both rooms, a batch at a time. */
export async function connectThrough(
    run: LostHolderRun,
    instance: LostHolderInstance,
    sockets: readonly HeldSocket[]
): Promise<void> {
    for (let start = 0; start < sockets.length; start += CONNECT_BATCH_SIZE) {
        const batch = sockets.slice(start, start + CONNECT_BATCH_SIZE);
        const connects = await Promise.all(batch.map(async (socket) => await writeSocketConnectTicket(run, instance, socket)));
        const results = await instance.runtime.runUntilAllCompletion(connects);
        expect(results.map((result) => ({ left: result.left, status: result.right?.status }))).toEqual(
            batch.map(() => ({ left: undefined, status: 'ok' }))
        );
        // One room at a time: a session's presence in two rooms shares its principal's rows, so they would conflict.
        for (const groupId of ROOM_IDS) {
            const presences = batch.map((socket) => toPresenceConnect(run, instance, { socket, groupId }));
            for (const result of await instance.runtime.runUntilAllCompletion(presences)) {
                expect(unwrapAppInboxResult(result)).not.toMatchObject({ status: 'inactive' });
            }
        }
    }
}

/** Stores the login and its socket's ticket, as the API's ticket issue does, and gives the connect that redeems it. */
export async function writeSocketConnectTicket(run: LostHolderRun, instance: LostHolderInstance, socket: HeldSocket) {
    await instance.runtime.authSessions.putSession(socket.authSession);
    const presentedTicket = await putAuthorisedWsTestTicket(instance.runtime.authSessions, {
        session: socket.authSession,
        ticket: `${socket.generationId}-${run.runId}`,
        generationVersion: socket.ticketGenerationVersion
    });
    return async () =>
        await instance.runtime.client.writeAuthorisedWsClientConnect({
            authSession: socket.authSession,
            generationId: socket.generationId,
            ...presentedTicket,
            holderId: instance.holderId,
            traceId: 'trace-lost-ws-connection-holder',
            input: { ...run.scope, clientInstanceId: 'browser', connectedAtEpochMs: socket.connectedAtEpochMs }
        });
}

function toPresenceConnect(
    run: LostHolderRun,
    instance: LostHolderInstance,
    { socket, groupId }: Readonly<{ socket: HeldSocket; groupId: string; }>
) {
    const connectedAtEpochMs = socket.connectedAtEpochMs + PRESENCE_AFTER_SOCKET_MS;
    const command = toPresenceConnectCommand({
        runtime: instance.runtime,
        groupRef: { ...run.scope, groupId },
        authority: socket.authSession,
        generationId: `${socket.generationId}-presence`,
        connectionGenerationId: socket.generationId,
        connectedAtEpochMs,
        expiresAtEpochMs: connectedAtEpochMs + PRESENCE_LEASE_MS,
        requestId: run.requestIdFor(`${groupId}-presence-${socket.generationId}`)
    });
    return async () => await instance.runtime.group.writeAuthenticatedGroupEntryUntilCompletion(command.enqueue, socket.authSession);
}
