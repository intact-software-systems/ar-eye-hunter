import type { RuntimeStateGuardedBatchEffect } from '../../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { GroupMutationComputedWrite, GroupSessionReservationWrite } from '../../mutation/group-mutation-contracts.ts';
import type { GroupMutationWriteInput } from '../../mutation/group-mutation-result.ts';
import { computeStandbySlotEffects } from './compute-standby-slot-effects.ts';
import { computeStandbySourceRelease } from './read-standby-switch.ts';

interface StandbySwitchEffects {
    readonly effects: RuntimeStateGuardedBatchEffect[];
    readonly source: Pick<GroupMutationComputedWrite, 'standbyRelease' | 'retiredStandbyObservations'>;
}

export function computeStandbySwitchEffects(
    { read, command, facts }: GroupMutationWriteInput,
    sessionReservationWrite: GroupSessionReservationWrite | null
): StandbySwitchEffects {
    const switchRead = read.standbySwitch;
    const reviewed = command.operation === 'changeGroupSession' &&
            (command.input.action === 'confirm-standby' || command.input.action === 'accept-standby')
        ? {
            previousSeatRoom: command.input.previousSeatRoom,
            previousStandbyRoom: command.input.previousStandbyRoom
        }
        : {};
    const standbyEffects = switchRead && sessionReservationWrite
        ? computeStandbySlotEffects({
            target: command.aggregateRef,
            before: read.sessionReservations?.value.waitlist ?? [],
            after: sessionReservationWrite.value.waitlist ?? [],
            slots: switchRead.slots,
            actor: command.input.actorPrincipalId,
            reviewed: { ...reviewed, ...switchRead.expiredPrior },
            releasingPrincipalId: switchRead.releasingPrincipalId
        })
        : [];
    const standbyRelease = switchRead && standbyEffects.length
        ? computeStandbySourceRelease(switchRead, facts)
        : undefined;
    const retiredStandby = standbyEffects.length ? switchRead?.retiredSource : undefined;
    return {
        effects: [...standbyEffects, ...(retiredStandby?.releases ?? [])],
        source: {
            ...(standbyRelease && { standbyRelease }),
            ...(retiredStandby && { retiredStandbyObservations: retiredStandby.observations })
        }
    };
}
