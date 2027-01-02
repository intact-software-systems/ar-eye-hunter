import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import type { GroupStateMutationCommand, GroupStateMutationService } from '../group-state-service-contracts.ts';
import type {
    GroupMutationComputed,
    GroupMutationComputedWrite,
    GroupMutationRead
} from '../mutation/group-mutation-contracts.ts';
import {
    computeNextGroupAdmissionStage,
    hasSameGroupAdmissionRows,
    toGroupAdmissionStage
} from '../mutation/membership/stage-group-admission.ts';
import { resolveGroupMutationTargetPrincipalId } from '../mutation/orchestration/resolve-group-mutation-target-identity.ts';
import {
    computeGroupStateInboxResult,
    validateGroupStateInboxResult,
    type GroupStateInboxDurableResult
} from './group-state-inbox-result.ts';

/** The join whose attempt is running, with the room as that join leaves it. */
export interface GroupJoinLeader {
    readonly command: Pick<GroupStateMutationCommand, 'command' | 'facts'>;
    readonly read: GroupMutationRead;
    readonly computed: GroupMutationComputedWrite;
    readonly snapshot: GroupSnapshot;
}

/** A waiting join of the same room, read for its own caller. */
export interface GroupJoinCompanionRead {
    readonly entry: ResourceEntry;
    readonly command: GroupStateMutationCommand;
    readonly read: GroupMutationRead;
}

/** A waiting join the leader's transaction writes, with the answer its own caller gets. */
export interface GroupJoinCompanionComputed {
    readonly entry: ResourceEntry;
    readonly command: GroupStateMutationCommand;
    readonly computed: GroupMutationComputedWrite;
    readonly durableResult: GroupStateInboxDurableResult;
    readonly snapshot: GroupSnapshot;
}

export interface ComputeGroupJoinCompanionsInput {
    readonly leader: GroupJoinLeader;
    readonly waiting: readonly GroupJoinCompanionRead[];
    readonly mutationService: Pick<GroupStateMutationService, 'compute' | 'validate'>;
}

/**
 * Admits each waiting join after the one before it, in order, as if their attempts had followed each other. Only a join
 * that adds its caller is taken. A refused, repeated or unreadable one is left out and answered by its own attempt, so
 * no caller is ever given another one's answer.
 */
export function computeGroupJoinCompanions(
    { leader, waiting, mutationService }: ComputeGroupJoinCompanionsInput
): readonly GroupJoinCompanionComputed[] {
    const group = leader.read.group;
    if (waiting.length === 0 || group === null || !isStageableJoin(leader.read, leader.computed)) {
        return [];
    }
    const sameGroupRows = waiting.filter(({ read }) => hasSameGroupAdmissionRows(read, leader.read));
    let stage = computeNextGroupAdmissionStage(
        toGroupAdmissionStage(group, leader.read, [leader.read, ...sameGroupRows.map(({ read }) => read)]),
        leader.computed,
        leader.command.facts.nowEpochMs
    );
    let snapshot = leader.snapshot;
    const principalIds = new Set([resolveGroupMutationTargetPrincipalId(leader.command.command)]);
    const admitted: GroupJoinCompanionComputed[] = [];
    for (const join of sameGroupRows) {
        const principalId = resolveGroupMutationTargetPrincipalId(join.command.command);
        if (principalIds.has(principalId)) {
            continue;
        }
        // The rows of the room come from the joins before; the presence summary stays the one the leader read.
        const read = { ...join.read, ...stage, presenceSummary: leader.read.presenceSummary };
        const companion = computeCompanion({ ...join, read }, snapshot, mutationService);
        if (companion !== undefined) {
            admitted.push(companion);
            principalIds.add(principalId);
            snapshot = companion.snapshot;
            stage = computeNextGroupAdmissionStage(stage, companion.computed, join.command.facts.nowEpochMs);
        }
    }
    return admitted;
}

function computeCompanion(
    { entry, command, read }: GroupJoinCompanionRead,
    currentSnapshot: GroupSnapshot,
    mutationService: ComputeGroupJoinCompanionsInput['mutationService']
): GroupJoinCompanionComputed | undefined {
    try {
        const computed = mutationService.compute(command, read);
        if (!isStageableJoin(read, computed) || mutationService.validate(command, read, computed).length > 0) {
            return undefined;
        }
        const resultInput = { command, read, computed, currentSnapshot, recordedEvent: undefined };
        const result = computeGroupStateInboxResult(resultInput);
        if (result.right?.kind !== 'group' || validateGroupStateInboxResult(resultInput, result).length > 0) {
            return undefined;
        }
        const { durableResult, snapshot } = result.right;
        return { entry, command, computed, durableResult, snapshot };
    }
    catch {
        // A refusal is thrown, and its own attempt computes and answers it again.
        return undefined;
    }
}

/**
 * A plain admission: it writes the room's row, and its room has no schedule. A scheduled room's seats, standby queue and
 * view audience are read per join and are no part of the stage, so its joins are admitted one at a time.
 */
function isStageableJoin(
    read: GroupMutationRead,
    computed: GroupMutationComputed
): computed is GroupMutationComputedWrite {
    return computed.outcome === 'write' && computed.guard.kind === 'group' &&
        read.sessionViewAudience === null && read.sessionReservations === null;
}
