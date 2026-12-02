import { computeMutationCommandDigest, decodeJsonWireValue } from '../../protocol/json-wire-identity.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { RuntimeStateRepositoryLike } from '../../../runtime-state/runtime-state-repository.ts';
import { RuntimeStateWriteConflictError } from '../../../runtime-state/optimistic-runtime-state-write.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { toGroupMutationEventId } from '../group-mutation-authority.ts';
import type { GroupMutationCommand, GroupMutationRead, GroupMutationFacts } from '../mutation/group-mutation-contracts.ts';
import { readGroupMutation } from '../mutation/read/read-group-mutation.ts';
import type { GroupStateRepository } from '../persistence/group-state-repository.ts';
import { readGroupSessionViewAudience } from './read-group-session-view-audience.ts';
import { computeGroupSessionMutation } from './compute-group-session-mutation.ts';
import { hasLiveStandbyPlace, standbyPlace, type StandbySlot } from './standby-commitments.ts';

export interface StandbySwitchRead {
    readonly slots: readonly StandbySlot[];
    readonly releasingPrincipalId?: string;
    readonly expiredPrior?: Pick<import('@shared/api/group-sessions/group-session-schedule.ts').GroupSessionChange, 'previousSeatRoom' | 'previousStandbyRoom'>;
    readonly release: {
        readonly command: Extract<GroupMutationCommand, { operation: 'changeGroupSession' }>;
        readonly read: GroupMutationRead;
    } | null;
}

export async function readStandbySwitch(
    repository: GroupStateRepository, runtime: RuntimeStateRepositoryLike, command: GroupMutationCommand,
    read: GroupMutationRead, now: number
): Promise<StandbySwitchRead | undefined> {
    if (!read.sessionReservations || !read.group || !readGroupSessionSchedule(read.group.value.metadata)?.liveStandby ||
        read.idempotency || (command.operation !== 'changeGroupSession' && !read.sessionReservations.value.waitlist?.length)) return;
    const actor = command.input.actorPrincipalId;
    const principals = (read.sessionReservations.value.waitlist ?? []).map(row => row.principalId);
    if (actor) principals.push(actor);
    const slots = await repository.readStandbySlots(command.aggregateRef, principals);
    const selection = { slots, release: null };
    if (command.operation !== 'changeGroupSession' || !actor) return selection;
    const { input } = command;
    if (input.action !== 'confirm-standby' && input.action !== 'accept-standby') return selection;
    const place = input.action === 'accept-standby' ? 'seat' : 'queue';
    const prior = slots.find(row => row.principalId === actor)?.stored?.value[place];
    const reviewed = place === 'seat' ? input.previousSeatRoom : input.previousStandbyRoom;
    if (!prior || isSameGroupRef(prior, command.aggregateRef)) return selection;
    const id = computeSha256CanonicalJson({ switch: command.commandId, prior, target: command.aggregateRef, actor });
    const release = {
        operation: 'changeGroupSession' as const, aggregateRef: prior, requestId: id, commandId: 'standby-release:' + id,
        input: { action: 'withdraw' as const, expectedScheduleRevision: 1, startsAtEpochMs: null,
            actorPrincipalId: actor, actorSessionId: input.actorSessionId, reason: null }
    };
    const { read: source } = await readGroupMutation({ repository, command: release, authSessionId: null });
    const schedule = source.group && readGroupSessionSchedule(source.group.value.metadata);
    const waiter = source.sessionReservations?.value.waitlist?.find(row => row.principalId === actor);
    if (!schedule || standbyPlace(waiter) !== place) throw new RuntimeStateWriteConflictError();
    const expired = !hasLiveStandbyPlace(waiter, now);
    if (!expired && (!reviewed || !isSameGroupRef(prior, reviewed))) return selection;
    const expiredPrior = expired && !reviewed ? (place === 'seat' ? { previousSeatRoom: prior } : { previousStandbyRoom: prior }) : undefined;
    const [audience, sourceSlots] = await Promise.all([
        readGroupSessionViewAudience(runtime, prior, now),
        repository.readStandbySlots(prior, source.sessionReservations!.value.waitlist!.map(row => row.principalId))
    ]);
    return { slots, ...(expiredPrior && { expiredPrior }), release: {
        read: { ...source, standbySwitch: { slots: sourceSlots, release: null, releasingPrincipalId: actor }, sessionViewAudience: audience },
        command: { ...release, input: { ...release.input, expectedScheduleRevision: schedule.revision } }
    } };
}

export function computeStandbySourceRelease(switchRead: StandbySwitchRead, facts: GroupMutationFacts) {
    if (!switchRead.release) return undefined;
    const { command, read } = switchRead.release;
    const hash = computeMutationCommandDigest(decodeJsonWireValue(command));
    const result = computeGroupSessionMutation({ command, read,
        facts: { ...facts, commandHash: hash, eventId: toGroupMutationEventId(hash, facts.nowEpochMs) } });
    if (result.outcome !== 'write') throw new RuntimeStateWriteConflictError();
    return result;
}
