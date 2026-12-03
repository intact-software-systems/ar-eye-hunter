import { type IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import {
    type GroupMutationDescriptor,
    type GroupMutationIngress,
    type GroupStateService
} from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import type { ClientEvent } from '@shared/api/client-types.ts';
import type {
    AuditStamp,
    Group,
    GroupEvent,
    GroupMember,
    GroupPresenceSession,
    GroupRef
} from '@shared/api/group-types.ts';
import { createTestGroup } from '../../../../packages/tests/create-test-group.ts';

import type { PGliteSql } from '../../src/db/pglite-sql-adapter.ts';

interface ApplyPGliteGroupMutationInput {
    readonly sql: PGliteSql;
    readonly service: GroupStateService;
    readonly descriptor: GroupMutationDescriptor;
    readonly authority: IssuedAuthSession;
}

interface CreateClientStateEventInput {
    readonly eventId: string;
    readonly occurredAtEpochMs: number;
    readonly snapshotVersion: number;
    readonly eventType?: ClientEvent['eventType'];
    readonly overrides?: Partial<ClientEvent>;
}

interface CreateGroupStateEventInput {
    readonly eventId: string;
    readonly occurredAtEpochMs: number;
    readonly snapshotVersion: number;
    readonly eventType?: GroupEvent['eventType'];
    readonly overrides?: Partial<GroupEvent>;
}

export function groupFixture(ref: GroupRef, displayName: string): Group {
    const audit = canonicalAuditStamp(1);
    return createTestGroup({
        ...ref,
        displayName,
        activeMemberCount: 1,
        ownerPrincipalId: 'alice',
        snapshotVersion: 1,
        metadataVersion: 1,
        rosterVersion: 1,
        presenceVersion: 0,
        created: audit,
        updated: audit
    });
}

export function activeMemberFixture(
    ref: GroupRef,
    principalId: string,
    role: GroupMember['role']
): Extract<GroupMember, { status: 'active'; }> {
    const audit = canonicalAuditStamp(1);
    return {
        ...ref,
        principalId,
        role,
        status: 'active',
        joined: audit,
        updated: audit,
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null,
        left: null,
        removed: null,
        banned: null
    };
}

/** Alice's active session in the group, its lease ending at the instant. */
export function presenceSessionFixture(ref: GroupRef, expiresAtEpochMs: number): GroupPresenceSession {
    return {
        ...ref,
        principalId: 'alice',
        sessionId: 'session-alice',
        generationId: 'generation-alice',
        connectionGenerationId: 'ws-generation-alice',
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: 1,
        status: 'active',
        disconnectedAtEpochMs: null,
        disconnectReason: null,
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: 1,
        expiresAtEpochMs
    };
}

export async function applyPGliteGroupMutation(
    input: ApplyPGliteGroupMutationInput
): Promise<void> {
    const { sql, service, descriptor, authority } = input;
    await applyPGliteGroupMutationIngress(
        sql,
        service,
        await service.captureMutationIngress(descriptor, authority)
    );
}

export async function applyPGliteGroupMutationIngress(
    sql: PGliteSql,
    service: GroupStateService,
    ingress: GroupMutationIngress
): Promise<void> {
    const command = {
        ...ingress,
        facts: {
            ...ingress.facts,
            attemptCount: 1,
            attemptAtEpochMs: ingress.facts.nowEpochMs,
            traceId: 'trace-pglite-state-mutation-test-runtime'
        }
    };
    const read = await service.read(command);
    const computed = service.compute(command, read);
    service.validate(command, read, computed);
    if (computed.outcome !== 'write') {
        return;
    }
    await sql.begin(async (transaction) => {
        await service.write(transaction, computed);
    });
}

export function createClientStateEvent(input: CreateClientStateEventInput): ClientEvent {
    const {
        eventId,
        occurredAtEpochMs,
        snapshotVersion,
        eventType = 'session-connected',
        overrides = {}
    } = input;
    return {
        applicationId: 'rallar-test',
        workspaceId: 'main',
        principalId: 'principal-1',
        eventId,
        eventType,
        snapshotVersion,
        occurredAtEpochMs,
        clientInstanceId: 'instance-1',
        sessionId: 'session-1',
        actor: {
            kind: 'service',
            serviceId: 'pglite-test'
        },
        reason: null,
        traceId: null,
        requestId: null,
        payload: {},
        ...overrides
    };
}

export function createGroupStateEvent(input: CreateGroupStateEventInput): GroupEvent {
    const {
        eventId,
        occurredAtEpochMs,
        snapshotVersion,
        eventType = 'session-connected',
        overrides = {}
    } = input;
    return {
        applicationId: 'rallar-test',
        workspaceId: 'main',
        groupId: 'room-1',
        eventId,
        eventType,
        snapshotVersion,
        causalRevision: {
            groupRevision: snapshotVersion,
            presenceRevision: 0
        },
        occurredAtEpochMs,
        actor: {
            kind: 'service',
            serviceId: 'pglite-test'
        },
        reason: null,
        traceId: null,
        requestId: null,
        payload: {},
        ...overrides
    };
}

export function canonicalAuditStamp(atEpochMs: number): AuditStamp {
    return {
        atEpochMs,
        actor: { kind: 'service', serviceId: 'pglite-test' },
        reason: null,
        traceId: null,
        requestId: null
    };
}
