import type { GroupPolicyDenied, GroupPolicyReasonCode } from '@shared/api/group-policy-types.ts';

import { GroupPolicyDeniedError } from '../../policy/group-policy-result.ts';
import type {
    GroupMutationCommand,
    GroupMutationComputedWrite,
    GroupMutationFacts,
    GroupMutationRead
} from '../group-mutation-contracts.ts';
import { computeGroupMutation } from '../orchestration/compute-group-mutation.ts';
import { computeNextGroupAdmissionStage, toGroupAdmissionStage } from './stage-group-admission.ts';
import { validateGroupCohortReads } from './validate-group-cohort-reads.ts';

export interface GroupCohortAdmissionFailure {
    readonly principalId: string;
    readonly code: GroupPolicyReasonCode | 'destination-missing' | 'approval-required';
    readonly message: string;
}

export interface GroupCohortAdmissionParticipant {
    readonly command: Extract<GroupMutationCommand, { operation: 'joinGroup' | 'acceptGroupInvite'; }>;
    readonly read: GroupMutationRead;
    readonly facts: GroupMutationFacts;
}

export interface GroupCohortAdmissionInput {
    readonly participants: readonly GroupCohortAdmissionParticipant[];
}

export type GroupCohortAdmissionResult =
    | Readonly<{ status: 'conflict'; }>
    | Readonly<{ status: 'admitted'; mutations: readonly GroupMutationComputedWrite[]; }>
    | (Readonly<{ status: 'denied'; }> & GroupCohortAdmissionFailure);

/** Prepares ordinary joins against the preceding join's result; the caller writes all or none in one transaction. */
export function computeGroupCohortAdmission(input: GroupCohortAdmissionInput): GroupCohortAdmissionResult {
    const first = input.participants[0];
    if (!first || input.participants.length > 16) {
        throw new TypeError('A group cohort requires between one and sixteen participant sessions');
    }
    if (!validateGroupCohortReads(input.participants, first)) {
        return { status: 'conflict' };
    }
    let group = first.read.group;
    if (group === null) {
        return {
            status: 'denied',
            principalId: first.command.targetPrincipalId,
            code: 'destination-missing',
            message: 'The destination room no longer exists.'
        };
    }
    const sessionFailure = computeSessionLimitFailure(input.participants, group.value.maxSessionsPerMember);
    if (sessionFailure) {
        return { status: 'denied', ...sessionFailure };
    }
    return stageAdmissions(input.participants, group);
}

function stageAdmissions(
    participants: readonly GroupCohortAdmissionParticipant[],
    initialGroup: NonNullable<GroupMutationRead['group']>
): GroupCohortAdmissionResult {
    let stage = toGroupAdmissionStage(
        initialGroup,
        participants[0].read,
        participants.map((participant) => participant.read)
    );
    const admittedPrincipals = new Set<string>();
    const mutations: GroupMutationComputedWrite[] = [];
    for (const participant of participants) {
        const principalId = participant.command.targetPrincipalId;
        if (admittedPrincipals.has(principalId)) {
            continue;
        }
        const read: GroupMutationRead = { ...participant.read, ...stage };
        const decision = computeParticipantAdmission(participant, read);
        if (decision.status !== 'admitted') {
            return decision;
        }
        const computed = decision.mutations[0];
        admittedPrincipals.add(principalId);
        if (!computed) {
            continue;
        }
        stage = computeNextGroupAdmissionStage(stage, computed, participant.facts.nowEpochMs);
        mutations.push(computed);
    }
    return { status: 'admitted', mutations };
}

function computeSessionLimitFailure(
    participants: readonly GroupCohortAdmissionParticipant[],
    maxSessionsPerMember: number | null
): GroupCohortAdmissionFailure | null {
    const sessionSets = new Map<string, Set<string>>();
    for (const participant of participants) {
        const principalId = participant.command.targetPrincipalId;
        const sessions = sessionSets.get(principalId) ??
            new Set(participant.read.targetAdmission?.value.admittedSessions.map((session) => session.sessionId) ?? []);
        const sessionId = participant.command.input.actorSessionId;
        if (sessionId === null) {
            throw new TypeError('Group cohort admission requires a consenting session');
        }
        sessions.add(sessionId);
        sessionSets.set(principalId, sessions);
        if (maxSessionsPerMember !== null && sessions.size > maxSessionsPerMember) {
            return {
                principalId,
                code: 'member-session-limit-reached',
                message: 'The destination cannot admit every selected player session.'
            };
        }
    }
    return null;
}

function computeParticipantAdmission(
    participant: GroupCohortAdmissionParticipant,
    read: GroupMutationRead
): GroupCohortAdmissionResult {
    const principalId = participant.command.targetPrincipalId;
    try {
        const computed = computeGroupMutation({ ...participant, read });
        if (computed.outcome === 'rejected' && computed.rejectionCode === 'group-policy-denied') {
            return deniedParticipant(principalId, computed.policyDenial);
        }
        if (computed.outcome === 'no-op' && read.targetMember?.status === 'active') {
            return { status: 'admitted', mutations: [] };
        }
        if (
            computed.outcome === 'no-op' ||
            computed.outcome === 'write' &&
                !computed.members.some((member) => member.principalId === principalId && member.status === 'active')
        ) {
            return {
                status: 'denied',
                principalId,
                code: 'approval-required',
                message: 'Every player needs destination approval before the group can move.'
            };
        }
        if (computed.outcome !== 'write') {
            throw new TypeError(`Unexpected group cohort admission outcome: ${computed.outcome}`);
        }
        return { status: 'admitted', mutations: [computed] };
    }
    catch (error) {
        if (error instanceof GroupPolicyDeniedError) {
            return deniedParticipant(principalId, error.denial);
        }
        throw error;
    }
}

function deniedParticipant(principalId: string, denial: GroupPolicyDenied): GroupCohortAdmissionResult {
    return { status: 'denied', principalId, code: denial.code, message: denial.message };
}
