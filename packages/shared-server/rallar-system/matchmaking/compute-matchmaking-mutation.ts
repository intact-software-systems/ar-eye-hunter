import type { MatchmakingPolicy } from '@shared/api/matchmaking/matchmaking-policy.ts';
import type { MatchmakingMutationResult, MatchmakingRefusal } from '@shared/api/matchmaking/matchmaking-request.ts';

import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import { computeRuntimeStateGuardedBatchWrite } from '../../runtime-state/guarded-batch/compute-runtime-state-guarded-batch-write.ts';
import { fenceRuntimeStateEntry } from '../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import { RuntimeStateWriteConflictError } from '../../runtime-state/optimistic-runtime-state-write.ts';
import {
    writeRuntimeStateConditionalBatch,
    type RuntimeStateConditionalBatch
} from '../../runtime-state/postgres/write-runtime-state-conditional-batch.ts';
import { writeAppOutboxInserts, type AppOutboxInsert } from '../app-outbox/app-outbox-insert.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE } from '../auth/persistence/auth-storage-keys.ts';
import { validateComputedProjection, type ComputedDataValidationIssue } from '../computed-data-validation.ts';
import {
    GroupMutationRejectedError,
    type GroupMutationComputedWrite
} from '../group-state/mutation/group-mutation-contracts.ts';
import { computeNewGroupCohortAdmission } from '../group-state/mutation/membership/compute-new-group-cohort-admission.ts';
import { writeGroupMutation } from '../group-state/mutation/write/write-group-mutation.ts';
import { GroupPolicyDeniedError } from '../group-state/policy/group-policy-result.ts';
import { computeMatchmakingPublication } from './compute-matchmaking-publication.ts';
import { computeMatchmakingStorage } from './compute-matchmaking-storage.ts';
import { computeMatchmaking } from './compute-matchmaking.ts';
import { computeMatchmakingDeadlines, matchmakingCommitDeadline } from './matchmaking-deadline.ts';
import {
    areMatchmakingPartiesCurrent,
    computeMatchmakingPartyGuards,
    computeMatchmakingPartyPresence,
    computeMatchmakingPartyStart,
    findActiveMatchmakingLogin,
    type MatchmakingAuthority,
    type MatchmakingPartyPresence
} from './matchmaking-party-authority.ts';
import type { MatchmakingPartyStart } from './matchmaking-party-search.ts';
import type {
    MatchmakingActor,
    MatchmakingIntent,
    MatchmakingTransition
} from './matchmaking-pool.ts';
import type { MatchmakingRepository } from './matchmaking-repository.ts';
import type { MatchmakingService } from './matchmaking-service.ts';

export interface MatchmakingMutation {
    readonly read: MatchmakingService.Read;
    readonly transition: MatchmakingTransition | null;
    readonly storage: RuntimeStateConditionalBatch | null;
    readonly outbox: readonly AppOutboxInsert[];
    readonly admissions: readonly GroupMutationComputedWrite[];
    readonly validBeforeEpochMs: number | null;
    readonly result: MatchmakingMutationResult;
}

export interface MatchmakingSettlementRead {
    readonly pool: MatchmakingRepository.Read;
    readonly nowEpochMs: number;
    readonly serviceId: string;
    readonly traceId: string;
    readonly finishedRetentionMs: number;
}

export interface MatchmakingExpiryRead extends MatchmakingSettlementRead {
    readonly policy: MatchmakingPolicy;
}

export interface MatchmakingSettlement {
    readonly transition: MatchmakingTransition;
    readonly storage: RuntimeStateConditionalBatch;
    readonly outbox: readonly AppOutboxInsert[];
}

export function computeMatchmakingExpiry(read: MatchmakingExpiryRead): MatchmakingSettlement | null {
    const transition = computeMatchmaking({
        partySearches: read.pool.partySearches,
        pool: read.pool.pool,
        policy: read.policy,
        nowEpochMs: read.nowEpochMs,
        command: { action: 'expire' }
    });
    return transition.finished.length ? computeMatchmakingSettlement(read, transition) : null;
}

/** Store the guarded pool and notify every affected principal in the enclosing AppInbox commit. */
export function computeMatchmakingSettlement(
    read: MatchmakingSettlementRead,
    transition: MatchmakingTransition,
    authority: MatchmakingAuthority = { guards: [], partySettingsPrincipalIds: [] }
): MatchmakingSettlement {
    const storage = computeMatchmakingStorage({
        read: read.pool,
        transition,
        finishedRetentionMs: read.finishedRetentionMs
    });
    const publication = computeMatchmakingPublication({
        before: read.pool.pool,
        previousRevision: read.pool.entry?.revision ?? 0,
        transition,
        publication: {
            serviceId: read.serviceId,
            traceId: read.traceId,
            createdAtEpochMs: read.nowEpochMs,
            retentionMs: read.finishedRetentionMs
        }
    }, authority.partySettingsPrincipalIds);
    return {
        transition,
        storage: {
            ...storage,
            batch: computeRuntimeStateGuardedBatchWrite({
                ...storage.batch,
                effects: [...storage.batch.effects, ...authority.guards, ...publication.provenance]
            })
        },
        outbox: publication.outbox
    };
}

export function computeMatchmakingMutation(read: MatchmakingService.Read): MatchmakingMutation {
    const { command } = read;
    if (command.groupId ? !read.eventAuthority : !isCurrentActor(read, command)) {
        return refused(read, 'unauthorized');
    }
    if (read.finished !== null) {
        return refused(read, 'search-ended');
    }
    if (command.capturedAtEpochMs === null || command.policy === null || command.serviceId === null) {
        throw new TypeError('Matchmaking execution requires winning ingress facts');
    }
    if (command.request.action === 'start' && read.pool.partyAccounts[command.principalId]!.account.partyId !== null) {
        return refused(read, 'party-required');
    }
    if (!areMatchmakingPartiesCurrent(read)) {
        return refused(read, 'party-changed');
    }
    const presence = computeMatchmakingPartyPresence(read);
    const partyStart = command.request.action === 'start-party' ? computeMatchmakingPartyStart(read, presence) : null;
    if (partyStart?.left !== undefined) {
        return refused(read, partyStart.left);
    }
    const event = read.eventAuthority;
    if (command.request.action === 'start-event' && !event?.gathering) {
        return refused(
            read,
            event?.manager.available && command.request.rosterRevision === event.manager.revision
                ? 'opponents-unavailable'
                : 'party-changed'
        );
    }
    const proposed = computeMatchmaking({
        partySearches: read.pool.partySearches,
        pool: read.pool.pool,
        policy: command.policy,
        nowEpochMs: read.nowEpochMs,
        command: toMatchmakingIntent(read, command.capturedAtEpochMs, partyStart?.right ?? null)
    }, event?.stale);
    const admissions = !presence || proposed.admission === null ? [] : computeAdmission(read, proposed);
    const transition = proposed.admission !== null && admissions.length === 0 ? failedAdmission(proposed) : proposed;
    return computeAcceptedMatchmakingMutation({ read, transition, admissions, presence, serviceId: command.serviceId });
}

interface AcceptedMatchmakingMutationInput {
    readonly presence: MatchmakingPartyPresence | undefined;
    readonly read: MatchmakingService.Read;
    readonly transition: MatchmakingTransition;
    readonly admissions: readonly GroupMutationComputedWrite[];
    readonly serviceId: string;
}

function computeAcceptedMatchmakingMutation(input: AcceptedMatchmakingMutationInput): MatchmakingMutation {
    const { read, transition, admissions, presence, serviceId } = input;
    const { command } = read;
    const settlement = computeMatchmakingSettlement(
        {
            pool: read.pool,
            serviceId,
            traceId: read.attempt.traceId,
            nowEpochMs: read.nowEpochMs,
            finishedRetentionMs: read.finishedRetentionMs
        },
        transition,
        computeMatchmakingAuthority(read, presence)
    );
    return {
        read,
        transition,
        storage: settlement.storage,
        admissions,
        validBeforeEpochMs: matchmakingCommitDeadline(
            read.eventAuthority,
            transition,
            presence?.validBeforeEpochMs ?? null
        ),
        outbox: [
            ...settlement.outbox,
            ...computeMatchmakingDeadlines({
                before: read.pool.pool,
                after: transition.pool,
                createdAtEpochMs: read.nowEpochMs,
                retentionMs: read.finishedRetentionMs,
                serviceId,
                traceId: read.attempt.traceId
            })
        ],
        result: {
            scope: command.scope,
            principalId: command.principalId,
            requestId: command.requestId,
            status: transition.rejection === null ? 'applied' : 'refused',
            searchId: transition.searchId,
            code: transition.rejection
        }
    };
}

function toMatchmakingIntent(
    read: MatchmakingService.Read,
    capturedAtEpochMs: number,
    party: MatchmakingPartyStart | null
): MatchmakingIntent {
    const { command } = read;
    const actor = {
        principalId: command.principalId,
        sessionId: command.sessionId,
        sessionIssuedAtEpochMs: command.sessionIssuedAtEpochMs,
        sessionExpiresAtEpochMs: command.sessionExpiresAtEpochMs,
        capturedAtEpochMs
    };
    if (command.request.action === 'start-event') {
        const gathering = read.eventAuthority?.gathering;
        if (!gathering) {
            throw new TypeError('An event search requires its admitted gathering');
        }
        return { ...actor, action: 'start-event', searchId: command.request.searchId, gathering };
    }
    if (command.request.action === 'start-party') {
        if (party === null) {
            throw new TypeError('Party search intent requires its admitted roster');
        }
        return { ...command.request, ...actor, party };
    }
    if (command.request.action === 'cancel' && read.searchBeganInEndedSession) {
        return { ...command.request, ...actor, action: 'cancel', beganInEndedSession: true };
    }
    return { ...command.request, ...actor };
}

function computeMatchmakingAuthority(
    read: MatchmakingService.Read,
    presence: MatchmakingPartyPresence | undefined
): MatchmakingAuthority {
    const party = computeMatchmakingPartyGuards(read);
    const sessions = read.sessions.map(({ entry }) =>
        fenceRuntimeStateEntry(AUTH_SESSIONS_BY_SESSION_NAMESPACE, entry)
    );
    return {
        guards: [
            ...sessions,
            ...presence?.guards ?? [],
            ...read.eventAuthority?.manager.fences ?? [],
            ...read.eventAuthority?.opponent?.fences ?? [],
            ...party.guards
        ],
        partySettingsPrincipalIds: party.partySettingsPrincipalIds
    };
}

export function validateMatchmakingMutation(
    read: MatchmakingService.Read,
    computed: MatchmakingMutation
): readonly ComputedDataValidationIssue[] {
    return validateComputedProjection(computeMatchmakingMutation(read), computed, 'Matchmaking mutation');
}

export async function writeMatchmakingSettlement(
    transaction: PSqlSql,
    computed: MatchmakingSettlement | MatchmakingMutation
): Promise<void> {
    if (computed.storage === null) {
        return;
    }
    await writeRuntimeStateConditionalBatch(transaction, computed.storage);
    await writeAppOutboxInserts(transaction, computed.outbox);
}

export async function writeMatchmakingMutation(transaction: PSqlSql, computed: MatchmakingMutation): Promise<void> {
    await writeMatchmakingSettlement(transaction, computed);
    for (const admission of computed.admissions) {
        await writeGroupMutation(transaction, admission);
    }
}

function isCurrentActor(read: MatchmakingService.Read, actor: MatchmakingActor): boolean {
    const session = findActiveMatchmakingLogin(read, actor.principalId, actor.sessionId);
    return session !== undefined && session.issuedAtEpochMs === actor.sessionIssuedAtEpochMs &&
        session.expiresAtEpochMs === actor.sessionExpiresAtEpochMs;
}

function computeAdmission(
    read: MatchmakingService.Read,
    transition: MatchmakingTransition
): readonly GroupMutationComputedWrite[] {
    if (transition.admission === null || read.admission === null) {
        throw new TypeError('Final confirmation requires complete group admission reads');
    }
    if (!transition.admission.participants.every((actor) => isCurrentActor(read, actor))) {
        return [];
    }
    const creation = read.admission.creation.read;
    if (
        creation.group !== null || creation.expiredGroupEntry !== null || creation.retiredGroup !== null ||
        creation.idempotency !== null
    ) {
        return [];
    }
    try {
        const admitted = computeNewGroupCohortAdmission(read.admission);
        if (admitted.status === 'conflict') {
            throw new RuntimeStateWriteConflictError();
        }
        return admitted.status === 'admitted' ? admitted.mutations : [];
    }
    catch (error) {
        if (error instanceof GroupMutationRejectedError || error instanceof GroupPolicyDeniedError) {
            return [];
        }
        throw error;
    }
}

function failedAdmission(transition: MatchmakingTransition): MatchmakingTransition {
    return {
        ...transition,
        admission: null,
        finished: transition.finished.map((search) =>
            search.reason !== 'matched' ? search : {
                ...search,
                reason: 'admission-denied',
                roomRef: null,
                leaderPrincipalId: null
            }
        )
    };
}

function refused(read: MatchmakingService.Read, code: MatchmakingRefusal): MatchmakingMutation {
    const { command } = read;
    return {
        read,
        transition: null,
        storage: null,
        admissions: [],
        validBeforeEpochMs: null,
        outbox: [],
        result: {
            scope: command.scope,
            principalId: command.principalId,
            requestId: command.requestId,
            status: 'refused',
            searchId: command.request.searchId,
            code
        }
    };
}
