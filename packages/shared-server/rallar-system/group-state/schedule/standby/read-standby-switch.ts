import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import {
    computeRuntimeStateObservations,
    type RuntimeStateObservations
} from '../../../../runtime-state/observation/runtime-state-observation.ts';
import { RuntimeStateWriteConflictError } from '../../../../runtime-state/optimistic-runtime-state-write.ts';
import type { RuntimeStateRepositoryLike } from '../../../../runtime-state/runtime-state-repository.ts';
import { computeSha256CanonicalJson } from '../../../protocol/compute-sha256-canonical-json.ts';
import { computeMutationCommandDigest, decodeJsonWireValue } from '../../../protocol/json-wire-identity.ts';
import { toGroupMutationEventId } from '../../group-mutation-authority.ts';
import type {
    GroupMutationCommand,
    GroupMutationFacts,
    GroupMutationRead
} from '../../mutation/group-mutation-contracts.ts';
import { readGroupMutation } from '../../mutation/read/read-group-mutation.ts';
import { groupStateGroupStorageKey } from '../../persistence/aggregate/group-aggregate-storage-keys.ts';
import type { GroupStateRepository } from '../../persistence/group-state-repository.ts';
import { GROUPS_NAMESPACE } from '../../persistence/group-state-runtime-namespaces.ts';
import { requireActiveGroup } from '../../policy/group-policy-primitives.ts';
import { computeUpdate } from '../../mutation/aggregate/compute-group-aggregate-mutation.ts';
import { computeGroupSessionMutation } from '../compute-group-session-mutation.ts';
import { readGroupSessionViewAudience } from '../read-group-session-view-audience.ts';
import {
    GROUP_SESSION_RESERVATIONS_NAMESPACE,
    withPendingTransfers,
    withScheduledDeviceConsents
} from '../reservations/group-session-reservation-storage.ts';
import { replaceSessionWaitlist } from '../reservations/group-session-waitlist.ts';
import { hasLiveStandbyPlace, standbyPlace, type StandbySlot } from './standby-commitments.ts';

export interface StandbySwitchRead {
    readonly slots: readonly StandbySlot[];
    readonly releasingPrincipalId?: string;
    readonly retiredSource?: {
        readonly observations: RuntimeStateObservations;
        readonly releases: readonly RuntimeStateGuardedBatchEffect[];
    };
    readonly expiredPrior?: Pick<
        import('@shared/api/group-sessions/group-session-schedule.ts').GroupSessionChange,
        'previousSeatRoom' | 'previousStandbyRoom'
    >;
    readonly release: {
        readonly command: Extract<GroupMutationCommand, { operation: 'changeGroupSession'; }>;
        readonly read: GroupMutationRead;
    } | null;
}

interface StandbySwitchInput {
    readonly repository: GroupStateRepository;
    readonly runtime: RuntimeStateRepositoryLike;
    readonly command: GroupMutationCommand;
    readonly read: GroupMutationRead;
    readonly now: number;
}

export async function readStandbySwitch(
    { repository, runtime, command, read, now }: StandbySwitchInput
): Promise<StandbySwitchRead | undefined> {
    if (
        !read.sessionReservations || !read.group || !readGroupSessionSchedule(read.group.value.metadata)?.liveStandby ||
        read.idempotency ||
        (command.operation !== 'changeGroupSession' && !read.sessionReservations.value.waitlist?.length)
    ) {
        return;
    }
    const actor = command.input.actorPrincipalId;
    const principals = (read.sessionReservations.value.waitlist ?? []).map((row) => row.principalId);
    if (actor) {
        principals.push(actor);
    }
    const slots = await repository.readStandbySlots(command.aggregateRef, principals);
    const selection = { slots, release: null };
    if (command.operation !== 'changeGroupSession' || !actor) {
        return selection;
    }
    const { input } = command;
    let place: 'queue' | 'seat' | null;
    if (input.action === 'confirm-standby') {
        place = 'queue';
    }
    else if (input.action === 'accept-standby') {
        place = 'seat';
    }
    else if (input.action === 'redeem-transfer') {
        const reservations = read.sessionReservations.value;
        const sender = reservations.pendingTransfers?.find((row) => row.digest === input.transferDigest)?.principalId;
        place = standbyPlace(reservations.waitlist?.find((row) => row.principalId === sender));
    }
    else {
        return selection;
    }
    if (!place) {
        return selection;
    }
    const prior = slots.find((row) => row.principalId === actor)?.stored?.value[place];
    const reviewed = input.action === 'redeem-transfer'
        ? undefined
        : (place === 'seat' ? input.previousSeatRoom : input.previousStandbyRoom);
    if (!prior || isSameGroupRef(prior, command.aggregateRef)) {
        return selection;
    }
    const id = computeSha256CanonicalJson({ switch: command.commandId, prior, target: command.aggregateRef, actor });
    const release = {
        operation: 'changeGroupSession' as const,
        aggregateRef: prior,
        requestId: id,
        commandId: 'standby-release:' + id,
        input: {
            action: 'withdraw' as const,
            expectedScheduleRevision: 1,
            startsAtEpochMs: null,
            actorPrincipalId: actor,
            actorSessionId: input.actorSessionId,
            reason: null
        }
    };
    const { read: source } = await readGroupMutation({ repository, command: release, authSessionId: null });
    const schedule = source.group && readGroupSessionSchedule(source.group.value.metadata);
    const waiter = source.sessionReservations?.value.waitlist?.find((row) => row.principalId === actor);
    if (!source.group || requireActiveGroup(source.group.value, now)) {
        if (place === 'queue' && reviewed && !isSameGroupRef(prior, reviewed)) {
            return selection;
        }
        const expiredPrior = place === 'seat' ? { previousSeatRoom: prior } : { previousStandbyRoom: prior };
        const key = groupStateGroupStorageKey(prior);
        // A retirement tombstone is permanent. Otherwise fence the observed room, including absence,
        // so renewal of an expired room before this command commits retries the player's decision.
        const observations = computeRuntimeStateObservations(
            source.retiredGroup ? [] : [
                { namespace: GROUPS_NAMESPACE, key, entry: source.group?.entry ?? source.expiredGroupEntry ?? null }
            ]
        );
        const stored = source.sessionReservations ?? await repository.findSessionReservationsEntry(prior);
        const releases: RuntimeStateGuardedBatchEffect[] = [];
        if (stored?.value.waitlist?.some((row) => row.principalId === actor && standbyPlace(row) === place)) {
            const seats = replaceSessionWaitlist(
                stored.value,
                stored.value.waitlist.filter((row) => row.principalId !== actor)
            );
            const value = withScheduledDeviceConsents(
                withPendingTransfers(
                    { ...prior, ...seats },
                    (stored.value.pendingTransfers ?? []).filter((transfer) => transfer.principalId !== actor)
                ),
                stored.value.alerts
            );
            releases.push({
                effectId: 'retired-standby-source',
                namespace: GROUP_SESSION_RESERVATIONS_NAMESPACE,
                key,
                operation: 'update-exact',
                expectedRevision: stored.entry.revision,
                expectedValue: stored.entry.value,
                expireAtTimestamp: stored.entry.expireAtTimestamp,
                value: JSON.stringify(value)
            });
        }
        return { ...selection, expiredPrior, retiredSource: { observations, releases } };
    }
    if (!schedule || standbyPlace(waiter) !== place) {
        throw new RuntimeStateWriteConflictError();
    }
    const expired = !hasLiveStandbyPlace(waiter, now);
    if (!expired && (!reviewed || !isSameGroupRef(prior, reviewed))) {
        return selection;
    }
    // The scoped seat can outlive its entry deadline while the ordinary lobby account already owns another seat.
    // The target fences that actual seat against the player's review independently.
    const expiredPrior = expired && (place === 'seat' || !reviewed)
        ? (place === 'seat' ? { previousSeatRoom: prior } : { previousStandbyRoom: prior })
        : undefined;
    const [audience, sourceSlots] = await Promise.all([
        readGroupSessionViewAudience(runtime, prior, now),
        repository.readStandbySlots(prior, source.sessionReservations!.value.waitlist!.map((row) => row.principalId))
    ]);
    return {
        slots,
        ...(expiredPrior && { expiredPrior }),
        release: {
            read: {
                ...source,
                standbySwitch: { slots: sourceSlots, release: null, releasingPrincipalId: actor },
                sessionViewAudience: audience
            },
            command: { ...release, input: { ...release.input, expectedScheduleRevision: schedule.revision } }
        }
    };
}

export function computeStandbySourceRelease(
    command: Extract<GroupMutationCommand, { operation: 'changeGroupSession' | 'updateGroup'; }>,
    read: GroupMutationRead,
    parentFacts: GroupMutationFacts
) {
    const commandHash = computeMutationCommandDigest(decodeJsonWireValue(command));
    const facts = { ...parentFacts, commandHash, eventId: toGroupMutationEventId(commandHash, parentFacts.nowEpochMs) };
    const result = command.operation === 'updateGroup'
        ? computeUpdate(command, read, facts)
        : computeGroupSessionMutation({ command, read, facts });
    if (result.outcome !== 'write') throw new RuntimeStateWriteConflictError();
    return result;
}
