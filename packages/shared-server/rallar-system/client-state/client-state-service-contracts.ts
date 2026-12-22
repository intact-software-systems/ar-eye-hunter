import type {
    ClientEvent,
    ClientPlatform,
    ClientPresenceSnapshot,
    ClientPrincipalRef,
    ClientScope,
    ClientSession,
    ClientSnapshot
} from '@shared/api/client-types.ts';
import type { StateEventPage } from '@shared/api/state-event-types.ts';

import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateOptimisticTransactionalRepositoryLike } from '../../runtime-state/runtime-state-repository.ts';
import type { PersistedAuthSession } from '../auth/persistence/persisted-auth-session.ts';
import type { PersistedWebSocketTicket } from '../auth/persistence/persisted-auth-ticket.ts';
import type { GroupStateMembershipCache } from '../group-state/snapshot/group-state-membership-cache.ts';
import type { ClientSessionExpiryCandidate } from '../presence/session-expiry.ts';
import type { ClientStateEventStore } from '../state-events/client-state-event-store.ts';
import type { StateEventListQuery } from '../state-events/state-event-listing.ts';
import type { WsConnectionHolderRecordReader } from './connection-holder/ws-connection-holder-record-reader.ts';
import type {
    ClientAuthorisedWsConnectRead,
    ClientAuthorisedWsConnectReadInput,
    ClientMutationCommand,
    ClientMutationComputed,
    ClientMutationComputedWrite,
    ClientMutationRead
} from './mutation/client-mutation-contracts.ts';
import { assertNeverClientMutationComputed } from './mutation/compute/compute-client-mutation-result.ts';
import type { ClientMutationReceipt } from './persistence/client-state-persistence-contracts.ts';

export type RegisterAuthorisedWsClientInput = Readonly<{
    applicationId?: string;
    workspaceId?: string;
    principalId?: string;
    clientInstanceId?: string;
    displayName?: string;
    userAgent?: string;
    platform?: ClientPlatform;
    capabilities?: readonly string[];
    connectedAtEpochMs?: number;
    expiresAtEpochMs?: number;
}>;

export const CLIENT_EXPIRED_SESSION_PAGE_SIZE = 50;

export interface ClientExpiredSessionPageInput {
    readonly atEpochMs: number;
    readonly afterKey: string | null;
}

export interface ClientExpiredSessionPage {
    readonly candidates: readonly ClientSessionExpiryCandidate[];
    readonly nextAfterKey: string | null;
}

export type ClientMutationWritten = Readonly<{
    snapshot: ClientSnapshot;
    event: ClientEvent | null;
}>;

export type ClientStateWritten = Readonly<{
    status: 'ok';
    result: ClientMutationWritten;
}>;

export type ClientStateService = Readonly<{
    /** The record of which process holds each socket generation, read outside any transaction. */
    connectionHolders: WsConnectionHolderRecordReader;
    /** The ticket row while it is stored, past its expiry too: only a missing row can no longer admit a connect. */
    readStoredWsTicket(ticketDigest: string): Promise<RuntimeStateEntryValue<PersistedWebSocketTicket> | null>;
    listSnapshots(scope: ClientScope): Promise<readonly ClientSnapshot[]>;
    readSnapshot(ref: ClientPrincipalRef): Promise<ClientSnapshot | undefined>;
    readPresenceSnapshot(ref: ClientPrincipalRef): Promise<ClientPresenceSnapshot | undefined>;
    listEvents(ref: ClientPrincipalRef): Promise<readonly ClientEvent[]>;
    listRecentEvents(
        ref: ClientPrincipalRef,
        query: StateEventListQuery
    ): Promise<readonly ClientEvent[]>;
    listEventPage(
        ref: ClientPrincipalRef,
        query: StateEventListQuery
    ): Promise<StateEventPage<ClientEvent>>;
    read(command: ClientMutationCommand): Promise<ClientMutationRead>;
    readAuthorisedWsConnect(input: ClientAuthorisedWsConnectReadInput): Promise<ClientAuthorisedWsConnectRead>;
    write(
        transaction: PSqlSql,
        computed: ClientMutationComputedWrite
    ): Promise<ClientMutationReceipt>;
    readExpiredSessionPage(input: ClientExpiredSessionPageInput): Promise<ClientExpiredSessionPage>;
    findSessionBySessionId(sessionId: string): Promise<ClientSession | undefined>;
    readIssuedAuthSession(sessionId: string): Promise<PersistedAuthSession | undefined>;
    observeSnapshot(snapshot: ClientSnapshot): Promise<ClientSnapshot>;
}>;

export type ClientStateMutationService = Pick<ClientStateService, 'read' | 'readAuthorisedWsConnect' | 'write'>;

export type ClientStateServiceDependencies = Readonly<{
    runtimeRepository: RuntimeStateOptimisticTransactionalRepositoryLike;
    clientStateEventStore: ClientStateEventStore;
    serviceId: string;
    timing?: import('../observability/timing.ts').RallarTimingSink;
    nowMs?: () => number;
    /** A backend-owned row-version-probed membership reader; absence reads the groups directly, in one statement. */
    groupMemberships?: Pick<GroupStateMembershipCache, 'readMemberships'>;
}>;

export function requiresClientWrite(
    computed: ClientMutationComputed
): computed is ClientMutationComputedWrite {
    switch (computed.outcome) {
        case 'write':
            return true;
        case 'no-op':
            return computed.persistIdempotency;
        case 'replay':
        case 'idempotency-conflict':
            return false;
        default:
            return assertNeverClientMutationComputed(computed);
    }
}

export function toClientMutationReceipt(
    computed: Exclude<ClientMutationComputed, { outcome: 'idempotency-conflict'; }>
): ClientMutationReceipt {
    return computed.receipt;
}

export function toClientStateWritten(
    computed: Exclude<ClientMutationComputed, { outcome: 'idempotency-conflict'; }>
): ClientStateWritten {
    switch (computed.outcome) {
        case 'write':
        case 'no-op':
        case 'replay':
            break;
        default:
            return assertNeverClientMutationComputed(computed);
    }
    return {
        status: 'ok',
        result: {
            snapshot: computed.snapshot,
            event: computed.event
        }
    };
}
