import { validateAuthoritativeClientSnapshot } from '@shared/api/authoritative-state-validation.ts';
import { assertFriendsPresenceRead } from '../../../friends/compute-friends-presence-publication.ts';
import { assertPartyMemberViewRead } from '../../../parties/party-member-view-publication.ts';
import { assertViewWatchSessionCleanup } from '../../../view-watch/view-watch-session-cleanup.ts';

import type { RuntimeStateEntryValue } from '@shared-server/runtime-state/runtime-state-json-store.ts';
import {
    // Receipt validation remains a direct dependency on its canonical owner.
    validateClientMutationIdempotencyRecordValue
} from '../../client-mutation-receipt-validation.ts';
import {
    validateClientEvent,
    validateClientInstance,
    validateClientPrincipal,
    validateClientRuntimeStateEntry,
    validateClientSession
} from '../../client-state-contract-validation.ts';
import { sameClientPrincipalRef } from '../../client-state-semantic-equality.ts';
import { ClientMutationRejectedError } from '../../validation/client-mutation-rejection.ts';
import { decodeClientValidationRecord, requireExactKeys } from '../../validation/client-record-validation.ts';
import { requirePositiveSafeInteger } from '../../validation/client-timestamp-validation.ts';
import { validateClientPrincipalRef } from '../../validation/validate-client-principal-ref.ts';
import { assertClientExpiredSessionAuthority } from '../assert-client-expired-session-authority.ts';

import type { ClientMutationCommand, ClientMutationRead } from '../client-mutation-contracts.ts';
import { resolveClientMutationAudienceReadScope } from '../resolve-client-mutation-audience-read-scope.ts';

const CLIENT_MUTATION_READ_KEYS: readonly string[] = [
    'authoritySession',
    'idempotency',
    'principal',
    'instance',
    'session',
    'expiredSessionEntry',
    'ticketGenerationVersion',
    'snapshot',
    'receiptEvent',
    'partyMemberView',
    'friendsPresence',
    'viewWatchCleanup',
    'audienceObservedAtEpochMs',
    'audienceGroupMemberships',
    'audienceCoMemberSessions'
];

export function assertClientMutationRead(
    command: ClientMutationCommand,
    read: ClientMutationRead
): void {
    const root = decodeClientValidationRecord(read, 'Client mutation read');
    requireExactKeys(root, CLIENT_MUTATION_READ_KEYS, 'Client mutation read');
    assertPartyMemberViewRead(command.aggregateRef, read.partyMemberView);
    assertFriendsPresenceRead(command.aggregateRef.principalId, read.friendsPresence);
    assertViewWatchSessionCleanup(command, read.viewWatchCleanup);
    assertNullableEntryValue(read.principal, 'Client principal read', validateClientPrincipal);
    assertNullableEntryValue(read.instance, 'Client instance read', validateClientInstance);
    assertNullableEntryValue(read.session, 'Client session read', validateClientSession);
    assertTicketGenerationVersionRead(command, read.ticketGenerationVersion);
    assertClientExpiredSessionAuthority({
        aggregateRef: command.aggregateRef,
        clientInstanceId: 'clientInstanceId' in command ? command.clientInstanceId : null,
        sessionId: 'sessionId' in command ? command.sessionId : null,
        liveSession: read.session,
        expiredSessionEntry: read.expiredSessionEntry
    });
    assertNullableEntryValue(
        read.idempotency,
        'Client idempotency read',
        validateClientMutationIdempotencyRecordValue
    );
    assertClientMutationSnapshotRead(command, read);
    if (!Number.isSafeInteger(read.audienceObservedAtEpochMs) || read.audienceObservedAtEpochMs < 0) {
        throw new ClientMutationRejectedError('Client mutation audience observation time is invalid');
    }
    assertClientMutationAudienceGroupScope(command, read.audienceGroupMemberships);
    assertClientMutationAudienceCoMemberSessions(command, read.audienceCoMemberSessions);
    assertClientMutationReadScope(command, read);
    assertClientMutationAudienceReadScope(command, read);
}

function assertClientMutationAudienceReadScope(
    command: ClientMutationCommand,
    read: ClientMutationRead
): void {
    if (
        resolveClientMutationAudienceReadScope(command, read) !== 'principal-audience' &&
        (read.audienceGroupMemberships.length > 0 || read.audienceCoMemberSessions.length > 0)
    ) {
        throw new ClientMutationRejectedError('Client mutation audience read is out of scope');
    }
}

/** The group-state read validated each audience group and member row as it decoded it; the client read adds scope. */
function assertClientMutationAudienceGroupScope(
    command: ClientMutationCommand,
    memberships: ClientMutationRead['audienceGroupMemberships']
): void {
    if (!Array.isArray(memberships)) {
        throw new ClientMutationRejectedError('Client mutation audience group memberships must be a list');
    }
    for (const { group } of memberships) {
        if (
            group.applicationId !== command.aggregateRef.applicationId ||
            group.workspaceId !== command.aggregateRef.workspaceId
        ) {
            throw new ClientMutationRejectedError(
                'Client mutation audience group membership is outside the requested scope'
            );
        }
    }
}

function assertClientMutationAudienceCoMemberSessions(
    command: ClientMutationCommand,
    audience: ClientMutationRead['audienceCoMemberSessions']
): void {
    if (!Array.isArray(audience)) {
        throw new ClientMutationRejectedError('Client mutation audience co-member sessions must be a list');
    }
    for (const [index, sessions] of audience.entries()) {
        const label = `Client mutation audience co-member sessions ${index}`;
        requireExactKeys(decodeClientValidationRecord(sessions, label), ['principalRef', 'activeSessions'], label);
        const principalRef = validateClientPrincipalRef(sessions.principalRef, `${label}.principalRef`);
        if (
            principalRef.applicationId !== command.aggregateRef.applicationId ||
            principalRef.workspaceId !== command.aggregateRef.workspaceId
        ) {
            throw new ClientMutationRejectedError(`${label} is wrongly scoped`);
        }
        if (!Array.isArray(sessions.activeSessions)) {
            throw new ClientMutationRejectedError(`${label}.activeSessions must be a list`);
        }
        for (const session of sessions.activeSessions) {
            validateClientSession(session, `${label}.session`);
            if (!sameClientPrincipalRef(session, principalRef)) {
                throw new ClientMutationRejectedError(`${label} carries another principal's session`);
            }
        }
    }
}

function assertClientMutationSnapshotRead(
    command: ClientMutationCommand,
    read: ClientMutationRead
): void {
    if (read.snapshot !== null) {
        try {
            validateAuthoritativeClientSnapshot(read.snapshot, command.aggregateRef);
        }
        catch (error) {
            throw new ClientMutationRejectedError(
                error instanceof Error ? error.message : 'Client snapshot read is invalid'
            );
        }
    }
    if (read.receiptEvent !== null) {
        validateClientEvent(read.receiptEvent, 'Stored client event');
        if (!sameClientPrincipalRef(read.receiptEvent, command.aggregateRef)) {
            throw new ClientMutationRejectedError(
                'Stored client event identity differs from its requested aggregate'
            );
        }
    }
}

function assertClientMutationReadScope(
    command: ClientMutationCommand,
    read: ClientMutationRead
): void {
    if (read.principal && !sameClientPrincipalRef(read.principal.value, command.aggregateRef)) {
        throw new ClientMutationRejectedError('Client principal read is wrongly scoped');
    }
    if (read.instance) {
        if (
            !('clientInstanceId' in command) ||
            !sameClientPrincipalRef(read.instance.value, command.aggregateRef) ||
            read.instance.value.clientInstanceId !== command.clientInstanceId
        ) {
            throw new ClientMutationRejectedError('Client instance read is wrongly scoped');
        }
    }
    assertClientMutationSessionReadScope(command, read);
    assertClientMutationIdempotencyRead(command, read);
}

function assertClientMutationSessionReadScope(
    command: ClientMutationCommand,
    read: ClientMutationRead
): void {
    if (!read.session) {
        return;
    }
    if (
        !('sessionId' in command) ||
        !sameClientPrincipalRef(read.session.value, command.aggregateRef) ||
        read.session.value.clientInstanceId !== command.clientInstanceId ||
        read.session.value.sessionId !== command.sessionId ||
        !read.session.value.generationId ||
        !Number.isSafeInteger(read.session.value.generationVersion) ||
        read.session.value.generationVersion < 1
    ) {
        throw new ClientMutationRejectedError('Client session read is invalid');
    }
}

function assertClientMutationIdempotencyRead(
    command: ClientMutationCommand,
    read: ClientMutationRead
): void {
    if (!read.idempotency) {
        return;
    }
    if (
        command.requestId === null ||
        read.idempotency.value.requestId !== command.requestId ||
        !/^sha256:[0-9a-f]{64}$/.test(read.idempotency.value.commandHash) ||
        read.idempotency.value.receipt.commandHash !== read.idempotency.value.commandHash
    ) {
        throw new ClientMutationRejectedError('Client idempotency read is invalid');
    }
}

function assertNullableEntryValue<T>(
    value: RuntimeStateEntryValue<T> | null,
    label: string,
    assertValue: (value: T, label: string) => void
): void {
    if (value === null) {
        return;
    }
    const wrapped = decodeClientValidationRecord(value, label);
    requireExactKeys(wrapped, ['entry', 'value'], label);
    validateClientRuntimeStateEntry(wrapped.entry, `${label}.entry`);
    assertValue(value.value, `${label}.value`);
}

/** Only an authorised WebSocket connect consumes a ticket, so only its read carries a ticket's generation version. */
function assertTicketGenerationVersionRead(
    command: ClientMutationCommand,
    ticketGenerationVersion: number | null
): void {
    if (ticketGenerationVersion === null) {
        return;
    }
    if (command.operation !== 'connectAuthorisedWsSession') {
        throw new ClientMutationRejectedError('Only an authorised WebSocket connect reads a ticket generation version');
    }
    requirePositiveSafeInteger(ticketGenerationVersion, 'Client mutation read ticketGenerationVersion');
}
