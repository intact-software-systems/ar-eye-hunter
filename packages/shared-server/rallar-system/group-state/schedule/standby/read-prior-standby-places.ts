import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupSessionPreview } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { GroupStateRepository } from '../../persistence/group-state-repository.ts';
import { requireActiveGroup } from '../../policy/group-policy-primitives.ts';
import { priorLobbySeatGroup } from './read-standby-lobby-seats.ts';
import { hasLiveStandbyPlace, standbyPlace } from './standby-commitments.ts';

interface ReadPriorStandbyPlacesInput {
    readonly repository: Pick<
        GroupStateRepository,
        'readStandbySlots' | 'findLobbyCommitmentEntry' | 'findGroupEntry' | 'findSessionReservationsEntry'
    >;
    readonly ref: GroupRef;
    readonly principalId: string;
    readonly now: number;
    readonly preview: GroupSessionPreview;
}

export async function readPriorStandbyPlaces(
    { repository, ref, principalId, now, preview }: ReadPriorStandbyPlacesInput
): Promise<GroupSessionPreview> {
    const [slots, ordinary] = await Promise.all([
        repository.readStandbySlots(ref, [principalId]),
        preview.participation === 'standby-offered' ? repository.findLobbyCommitmentEntry(ref, principalId) : null
    ]);
    const commitment = slots[0]?.stored?.value;
    const isLive = async (prior: GroupRef | null | undefined, place: 'seat' | 'queue') => {
        if (!prior || isSameGroupRef(prior, ref)) {
            return null;
        }
        const [group, rows] = await Promise.all([
            repository.findGroupEntry(prior),
            repository.findSessionReservationsEntry(prior)
        ]);
        if (!group || requireActiveGroup(group.value, now)) {
            return null;
        }
        const waiter = rows?.value.waitlist?.find((row) => row.principalId === principalId);
        return standbyPlace(waiter) === place && hasLiveStandbyPlace(waiter, now) ? prior : null;
    };
    const [scheduledSeat, queue] = await Promise.all([
        isLive(commitment?.seat, 'seat'),
        isLive(commitment?.queue, 'queue')
    ]);
    const seat = scheduledSeat ?? (ordinary?.value.seat?.status === 'standby-accepted'
        ? undefined
        : priorLobbySeatGroup(ordinary?.value, ref, now));
    return {
        ...preview,
        ...(queue && { previousStandbyRoom: queue }),
        ...(preview.participation === 'standby-offered' && seat && !isSameGroupRef(seat, ref) &&
            { previousSeatRoom: seat })
    };
}
