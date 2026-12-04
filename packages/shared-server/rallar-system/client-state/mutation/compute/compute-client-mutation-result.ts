import { toClientCoMemberView } from '@shared/api/client-co-member-view.ts';
import type {
    ClientEvent,
    ClientInstance,
    ClientPrincipal,
    ClientSession,
    ClientSnapshot
} from '@shared/api/client-types.ts';
import { computeRuntimeStateObservations } from '../../../../runtime-state/observation/runtime-state-observation.ts';
import { computeWsOutboxInsert } from '../../../app-outbox/app-outbox-insert.ts';
import { computeFriendsPresencePublication } from '../../../friends/compute-friends-presence-publication.ts';
import { computePartyMemberViewPublication } from '../../../parties/party-member-view-publication.ts';
import {
    computeClientStateSyncEntries,
    type ComputedClientStateSync
} from '../../../state-sync/state-sync-entry-computation.ts';
import {
    computePrincipalStateSyncAudience,
    toPrincipalAudienceSessions,
    type PrincipalStateSyncAudience
} from '../../../state-sync/state-sync-principal-audience.ts';
import { computeViewWatchSessionCleanup } from '../../../view-watch/view-watch-session-cleanup.ts';
import { combineGuardedViewPublications } from '../../../websocket/outbox/guarded-view-publication.ts';
import { compareClientStateInstanceStorageKeys } from '../../persistence/client-state-instance-storage-key.ts';
import type { ClientMutationReceipt } from '../../persistence/client-state-persistence-contracts.ts';
import { compareClientStateSessionStorageKeys } from '../../persistence/client-state-session-storage-key.ts';
import { ClientMutationRejectedError } from '../../validation/client-mutation-rejection.ts';
import type {
    ClientMutationCommand,
    ClientMutationComputed,
    ClientMutationComputedNonPersistedNoOp,
    ClientMutationComputedPersistedNoOp,
    ClientMutationDomainAppliedWrite,
    ClientMutationDomainPersistedNoOp,
    ClientMutationRead,
    ConditionalCandidate
} from '../client-mutation-contracts.ts';
import { toClientMutationActor } from './compute-client-mutation-state.ts';
import { computeClientPersistence } from './compute-client-persistence.ts';
import { toClientSnapshotProvenanceFacts } from './to-client-snapshot-provenance-facts.ts';

export type AppliedClientMutationInput = Readonly<{
    command: ClientMutationCommand;
    read: ClientMutationRead;
    principal: ClientPrincipal;
    instance: ConditionalCandidate<ClientInstance>;
    session: ConditionalCandidate<ClientSession>;
    eventType: ClientEvent['eventType'];
    clientInstanceId?: string;
    sessionId?: string;
}>;

export function computeClientMutationResult(
    input: AppliedClientMutationInput
): ClientMutationComputed {
    const { command, read, principal, instance, session } = input;
    const { facts } = command;
    const stateRevision = read.principal ? read.principal.entry.revision + 2 : 1;
    const event = toClientEvent(input);
    const snapshot = toComputedClientSnapshot({
        read,
        principal,
        instance,
        session,
        stateRevision
    });
    const audience = computePrincipalStateSyncAudience({
        principalRef: command.aggregateRef,
        ownSessions: toPrincipalAudienceSessions(snapshot.principal, snapshot.activeSessions),
        coMemberSessions: read.audienceCoMemberSessions,
        groupMemberships: read.audienceGroupMemberships,
        nowEpochMs: read.audienceObservedAtEpochMs
    });
    const stateSync = toClientStateSync({ command, snapshot, event, audience });
    const stateSyncEntries = stateSync.flatMap((computed) => computeClientStateSyncEntries(computed, facts.serviceId));
    const outbox = stateSyncEntries.map(({ entry, message }) => ({
        write: computeWsOutboxInsert({
            entry,
            admissionNamespace: facts.wsOutboundAdmissionNamespace,
            provenance: toClientSnapshotProvenanceFacts({
                message,
                principalRef: snapshot.principal,
                audience,
                expiresAtMs: entry.audit.expiryTs.epochMilliseconds
            })
        }),
        message
    }));
    const friendsPresence = computeFriendsPresencePublication(command, read, snapshot);
    const viewPublication = combineGuardedViewPublications([
        computePartyMemberViewPublication(command, read, snapshot),
        friendsPresence?.publication ?? null
    ]);
    const receipt = toAppliedClientMutationReceipt({
        command,
        read,
        principal,
        event,
        stateRevision,
        outboxIds: [
            ...outbox.map(({ write }) => write.entry.key.resourceId),
            ...viewPublication?.outbox.map((write) => write.entry.key.resourceId) ?? []
        ]
    });
    const computed: ClientMutationDomainAppliedWrite = {
        outcome: 'write',
        principal: read.principal
            ? { operation: 'update', value: principal, expectedRevision: read.principal.entry.revision }
            : { operation: 'insert', value: principal },
        instance,
        session,
        event,
        snapshot,
        receipt,
        idempotency: command.requestId === null
            ? null
            : { requestId: command.requestId, commandHash: facts.commandHash, receipt },
        viewPublication,
        viewObservations: computeRuntimeStateObservations(friendsPresence?.observations ?? []),
        viewWatchCleanup: computeViewWatchSessionCleanup(read.viewWatchCleanup),
        stateSync,
        outbox,
        ownAudienceSessionIds: audience.ownSessionIds,
        coMemberAudienceSessionIds: audience.coMemberSessionIds
    };
    return { ...computed, persistence: computeClientPersistence(computed, facts) };
}

export function computeClientMutationNoOp(
    input: Readonly<{
        command: ClientMutationCommand;
        read: ClientMutationRead;
        persistIdempotency?: boolean;
    }>
): ClientMutationComputedPersistedNoOp | ClientMutationComputedNonPersistedNoOp {
    const { command, read, persistIdempotency = true } = input;
    const principal = read.principal?.value;
    if (!principal) {
        throw new ClientMutationRejectedError(
            `Client principal not found: ${command.aggregateRef.principalId}`
        );
    }
    const receipt = toNoOpClientMutationReceipt(command, read);
    const snapshot = requireClientMutationReadSnapshot(read, command);
    if (persistIdempotency && command.requestId !== null) {
        const computed: ClientMutationDomainPersistedNoOp = {
            outcome: 'no-op',
            persistIdempotency: true,
            aggregateRef: command.aggregateRef,
            idempotency: {
                requestId: command.requestId,
                commandHash: command.facts.commandHash,
                receipt
            },
            receipt,
            snapshot,
            event: null
        };
        return { ...computed, persistence: computeClientPersistence(computed, command.facts) };
    }
    return {
        outcome: 'no-op',
        persistIdempotency: false,
        receipt,
        snapshot,
        event: null
    };
}

export function requireClientMutationReadSnapshot(
    read: ClientMutationRead,
    command: ClientMutationCommand
): ClientSnapshot {
    if (!read.snapshot) {
        throw new ClientMutationRejectedError(
            `Client snapshot not found: ${command.aggregateRef.principalId}`
        );
    }
    return read.snapshot;
}

export function assertNeverClientMutationComputed(value: never): never {
    throw new Error(`Unhandled client mutation outcome: ${JSON.stringify(value)}`);
}

function toComputedClientSnapshot(
    input: Readonly<{
        read: ClientMutationRead;
        principal: ClientPrincipal;
        instance: ConditionalCandidate<ClientInstance>;
        session: ConditionalCandidate<ClientSession>;
        stateRevision: number;
    }>
): ClientSnapshot {
    const { read, principal, instance, session, stateRevision } = input;
    const instances = [...(read.snapshot?.instances ?? [])];
    if (instance.operation !== 'none') {
        const index = instances.findIndex(
            (candidate) => candidate.clientInstanceId === instance.value.clientInstanceId
        );
        if (index < 0) {
            instances.push(instance.value);
        }
        else {
            instances[index] = instance.value;
        }
    }
    const activeSessions = [...(read.snapshot?.activeSessions ?? [])];
    applySessionCandidate(activeSessions, session);
    instances.sort(compareClientStateInstanceStorageKeys);
    activeSessions.sort(compareClientStateSessionStorageKeys);
    const lastSeenAtEpochMs = activeSessions.reduce<number | null>(
        (latest, candidate) =>
            latest === null
                ? candidate.lastHeartbeatAtEpochMs
                : Math.max(latest, candidate.lastHeartbeatAtEpochMs),
        principal.lastSeenAtEpochMs
    );
    return {
        stateRevision,
        principal,
        instances,
        activeSessions,
        isOnline: activeSessions.length > 0,
        activeSessionCount: activeSessions.length,
        lastSeenAtEpochMs
    };
}

function applySessionCandidate(
    activeSessions: ClientSession[],
    session: ConditionalCandidate<ClientSession>
): void {
    if (session.operation === 'none') {
        return;
    }
    const index = activeSessions.findIndex(
        (candidate) =>
            candidate.clientInstanceId === session.value.clientInstanceId &&
            candidate.sessionId === session.value.sessionId
    );
    const isActive = session.value.status === 'active' && session.value.disconnectedAtEpochMs === null;
    if (isActive && index < 0) {
        activeSessions.push(session.value);
    }
    else if (isActive) {
        activeSessions[index] = session.value;
    }
    else if (index >= 0) {
        activeSessions.splice(index, 1);
    }
}

interface ClientStateSyncInput {
    readonly command: ClientMutationCommand;
    readonly snapshot: ClientSnapshot;
    readonly event: ClientEvent;
    readonly audience: PrincipalStateSyncAudience;
}

/** The own snapshot and event always; the co-member view only when a co-member session can receive it. */
function toClientStateSync(input: ClientStateSyncInput): readonly ComputedClientStateSync[] {
    const { command, snapshot, event, audience } = input;
    const common = {
        commandId: command.commandId,
        aggregateRef: command.aggregateRef,
        audience: {
            kind: 'principal' as const,
            applicationId: command.aggregateRef.applicationId,
            workspaceId: command.aggregateRef.workspaceId,
            resourceId: command.aggregateRef.principalId
        },
        createdAtEpochMs: command.facts.nowEpochMs,
        expireAtEpochMs: command.facts.expireAtEpochMs,
        traceId: command.facts.traceId
    };
    return [
        {
            ...common,
            acceptedCausalRevision: snapshot.stateRevision,
            effects: [{ effectKind: 'principal-state', payloadKind: 'snapshot', payload: snapshot }]
        },
        {
            ...common,
            acceptedCausalRevision: event.snapshotVersion,
            effects: [{ effectKind: 'principal-state', payloadKind: 'event', payload: event }]
        },
        ...(audience.coMemberSessionIds.length === 0 ? [] : [{
            ...common,
            acceptedCausalRevision: snapshot.stateRevision,
            effects: [{
                effectKind: 'principal-state' as const,
                payloadKind: 'co-member-view' as const,
                payload: toClientCoMemberView(snapshot)
            }]
        }])
    ];
}

function toAppliedClientMutationReceipt(
    input: Readonly<{
        command: ClientMutationCommand;
        read: ClientMutationRead;
        principal: ClientPrincipal;
        event: ClientEvent;
        stateRevision: number;
        outboxIds: readonly string[];
    }>
): ClientMutationReceipt {
    const { command, read, principal, event, stateRevision, outboxIds } = input;
    return {
        commandId: command.commandId,
        requestId: command.requestId,
        commandHash: command.facts.commandHash,
        aggregateRef: command.aggregateRef,
        outcome: 'applied',
        attemptCount: command.facts.attemptCount,
        acceptedStorageRevision: read.principal ? read.principal.entry.revision + 1 : 0,
        stateRevision,
        snapshotVersion: principal.snapshotVersion,
        presenceVersion: principal.presenceVersion,
        eventId: event.eventId,
        outboxIds
    };
}

function toNoOpClientMutationReceipt(
    command: ClientMutationCommand,
    read: ClientMutationRead
): ClientMutationReceipt {
    const principal = read.principal?.value;
    if (!principal) {
        throw new ClientMutationRejectedError(
            `Client principal not found: ${command.aggregateRef.principalId}`
        );
    }
    return {
        commandId: command.commandId,
        requestId: command.requestId,
        commandHash: command.facts.commandHash,
        aggregateRef: command.aggregateRef,
        outcome: 'no-op',
        attemptCount: command.facts.attemptCount,
        acceptedStorageRevision: read.principal.entry.revision,
        stateRevision: read.principal.entry.revision + 1,
        snapshotVersion: principal.snapshotVersion,
        presenceVersion: principal.presenceVersion,
        eventId: null,
        outboxIds: []
    };
}

function toClientEvent(input: AppliedClientMutationInput): ClientEvent {
    const { command, principal, eventType, clientInstanceId, sessionId } = input;
    return {
        ...command.aggregateRef,
        eventId: command.facts.eventId,
        eventType,
        snapshotVersion: principal.snapshotVersion,
        clientInstanceId: clientInstanceId ?? null,
        sessionId: sessionId ?? null,
        occurredAtEpochMs: command.facts.nowEpochMs,
        actor: toClientMutationActor(command.input, principal, command.facts),
        reason: command.input.reason,
        traceId: command.facts.traceId,
        requestId: command.requestId,
        payload: {}
    };
}
