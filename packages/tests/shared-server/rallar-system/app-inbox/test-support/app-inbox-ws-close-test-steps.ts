import { expect } from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { AppClientInboxService } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-service.ts';
import { toAuthorisedWsClientConnection } from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import { requireGroupStateWritten } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-result-codec.ts';
import type { GroupStateInboxDurableResult } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-result.ts';
import { GroupStateInboxService } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-service.ts';
import type { ConnectGroupPresenceSessionRequest, StateScope } from '@shared/api/state-types.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { Either } from '@shared/resilience/Either.ts';

import { TEST_WS_CONNECTION_HOLDER_ID } from '../../client-state/connection-holder/test-support/test-ws-connection-holder.ts';
import { dequeueNext, waitForQueuedType } from './app-inbox-queue-entry-test-helpers.ts';
import {
    toWsCloseHarnessTicket,
    type AppInboxWsCloseHarness,
    type AuthorisedWsCloseFacts
} from './app-inbox-ws-close-test-harness.ts';

const SCOPE: StateScope = {
    applicationId: 'ar-eye-hunter',
    workspaceId: 'default'
};
// Every group case keeps production's order: a browser joins a room after its socket opened, so its presence is dated
// after the generation's start, and its socket closes after that presence.
export const PRESENCE_AFTER_SOCKET_MS = 50;
export const CLOSE_AFTER_SOCKET_MS = 500;

export function closedAfterPresence(facts: AuthorisedWsCloseFacts): AuthorisedWsCloseFacts {
    return { ...facts, disconnectedAtEpochMs: facts.input.connectedAtEpochMs + CLOSE_AFTER_SOCKET_MS };
}

export async function enqueueClientClose(
    service: AppClientInboxService,
    facts: AuthorisedWsCloseFacts
): Promise<ResourceEntry> {
    return await service.enqueueAuthorisedWsClientDisconnect({
        connection: toAuthorisedWsClientConnection({
            authSession: facts.authSession,
            generationId: facts.generationId,
            input: facts.input
        }),
        disconnectedAtEpochMs: facts.disconnectedAtEpochMs,
        reason: facts.reason
    });
}

/** What the upgrade route enqueues for a connect whose outcome it never saw. */
export async function enqueueConnectAbandon(
    service: AppClientInboxService,
    facts: AuthorisedWsCloseFacts
): Promise<ResourceEntry> {
    return await service.enqueueAuthorisedWsClientConnectAbandon({
        connection: toAuthorisedWsClientConnection({
            authSession: facts.authSession,
            generationId: facts.generationId,
            input: facts.input
        }),
        ticketDigest: await hashAuthSecret(toWsCloseHarnessTicket(facts.generationId)),
        disconnectedAtEpochMs: facts.disconnectedAtEpochMs,
        reason: 'websocket-connect-failed'
    });
}

export async function enqueueGroupClose(
    service: GroupStateInboxService,
    facts: AuthorisedWsCloseFacts
): Promise<number> {
    return await service.enqueueGroupSessionCleanup({
        connection: toAuthorisedWsClientConnection({
            authSession: facts.authSession,
            generationId: facts.generationId,
            input: facts.input
        }),
        disconnectedAtEpochMs: facts.disconnectedAtEpochMs,
        reason: facts.reason
    });
}

export async function createRoom(
    harness: AppInboxWsCloseHarness,
    groupId: string
): Promise<void> {
    const pending = harness.group.writeAuthenticatedGroupEntryUntilCompletion({
        traceId: 'trace-test-fixture',
        type: AppInboxType.GROUP_CREATE,
        resourceId: `create-${groupId}`,
        contextId: `${SCOPE.applicationId}:${SCOPE.workspaceId}:${groupId}`,
        senderId: harness.authSession.clientId,
        data: {
            scope: SCOPE,
            request: {
                groupId,
                displayName: groupId,
                kind: 'room',
                joinMode: 'open',
                createdByPrincipalId: harness.authSession.clientId,
                actorPrincipalId: harness.authSession.clientId,
                actorSessionId: harness.authSession.sessionId,
                requestId: `create-${groupId}`
            }
        }
    }, harness.authSession);
    await waitForQueuedType(harness.queue, AppInboxType.GROUP_CREATE);
    await dequeueNext(harness.reader);
    const result = await pending;
    if (!result.right) {
        throw new Error('Expected group creation result');
    }
    expect(requireGroupStateWritten(result.right).status).toBe('created');
}

export interface EnqueueGroupConnectInput {
    readonly harness: AppInboxWsCloseHarness;
    readonly groupId: string;
    readonly facts: AuthorisedWsCloseFacts;
    readonly presence: Pick<ConnectGroupPresenceSessionRequest, 'generationId' | 'connectedAtEpochMs' | 'expiresAtEpochMs'>;
}

export function enqueueGroupConnect(
    input: EnqueueGroupConnectInput
): Promise<Either<AppInboxFailure, GroupStateInboxDurableResult>> {
    const { harness, groupId, facts } = input;
    const presence = input.presence;
    return harness.group.writeAuthenticatedGroupEntryUntilCompletion({
        traceId: 'trace-test-fixture',
        type: AppInboxType.GROUP_PRESENCE_CONNECT,
        resourceId: `presence-${groupId}-${presence.generationId}-${facts.generationId}`,
        contextId: `${SCOPE.applicationId}:${SCOPE.workspaceId}:${groupId}`,
        senderId: harness.authSession.clientId,
        data: {
            scope: SCOPE,
            groupId,
            sessionId: facts.authSession.sessionId,
            request: {
                principalId: facts.authSession.clientId,
                generationId: presence.generationId,
                connectionGenerationId: facts.generationId,
                publicationKey: null,
                connectedAtEpochMs: presence.connectedAtEpochMs,
                lastHeartbeatAtEpochMs: presence.connectedAtEpochMs,
                expiresAtEpochMs: presence.expiresAtEpochMs,
                actorPrincipalId: facts.authSession.clientId,
                actorSessionId: facts.authSession.sessionId,
                requestId: `presence-${groupId}-${presence.generationId}-${facts.generationId}`
            }
        }
    }, harness.authSession);
}

export async function connectGroupPresence(input: EnqueueGroupConnectInput): Promise<GroupStateInboxDurableResult> {
    const { harness } = input;
    const pending = enqueueGroupConnect(input);
    await waitForQueuedType(harness.queue, AppInboxType.GROUP_PRESENCE_CONNECT);
    await dequeueNext(harness.reader);
    const result = await pending;
    if (result.right === undefined) {
        throw new Error('Expected a group presence connect result');
    }
    return result.right;
}

export async function readActiveConnectionGenerations(
    harness: AppInboxWsCloseHarness,
    groupId: string
): Promise<readonly string[]> {
    return (await harness.groups.listAllPresenceSessions())
        .filter((session) => session.groupId === groupId && session.disconnectedAtEpochMs === null)
        .map((session) => session.connectionGenerationId);
}

/** The generations the harness's connects recorded under a holder, as a survivor would page them. */
export async function readHeldGenerations(
    harness: AppInboxWsCloseHarness,
    holderId: string = TEST_WS_CONNECTION_HOLDER_ID
): Promise<readonly string[]> {
    const page = await harness.clientState.connectionHolders.readHolderPage({
        holderId,
        afterKey: null,
        limit: 100
    });
    return page.records.map((entry) => entry.record.connection.generationId);
}
