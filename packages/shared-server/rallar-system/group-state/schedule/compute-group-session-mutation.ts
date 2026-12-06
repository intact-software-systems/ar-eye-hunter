import { activeSessionHost } from './active-session-host.ts';
import { readGroupSessionSchedule, toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import type {
    GroupMutationCommand,
    GroupMutationComputed,
    GroupMutationFacts,
    GroupMutationRead
} from '../mutation/group-mutation-contracts.ts';
import { noOp, rejected, rejectedByGroupPolicy, requireGroup } from '../mutation/group-mutation-result.ts';
import { canMutateActiveGroup } from '../policy/group-lifecycle-policy.ts';
import { computeSessionWrite, type GroupSessionMutation } from './group-session-write.ts';
import { computeAccountReservationChange } from './reservations/compute-account-reservation-change.ts';
import { computeReservationTransfer } from './reservations/compute-reservation-transfer.ts';
import { replaceSessionWaitlist, rescheduleReservations, transferableSessionPrincipals } from './reservations/group-session-waitlist.ts';
import { settleScheduledSeats } from './reservations/settle-scheduled-seats.ts';
import { withPendingTransfers } from './reservations/group-session-reservation-storage.ts';
import { changeScheduledAlertConsent } from './seat-alerts/change-scheduled-alert-consent.ts';

/** Schedule edits and account intent share the same group CAS as admission and retirement. */
interface ComputeGroupSessionMutationInput {
    readonly command: Extract<GroupMutationCommand, { operation: 'changeGroupSession'; }>;
    readonly read: GroupMutationRead;
    readonly facts: GroupMutationFacts;
    readonly seriesId?: string;
}

export function computeGroupSessionMutation(
    { command, read, facts, seriesId }: ComputeGroupSessionMutationInput
): GroupMutationComputed {
    const stored = requireGroup(read, command.aggregateRef);
    const active = canMutateActiveGroup({ group: stored.value, nowEpochMs: facts.attemptAtEpochMs });
    if (!active.allowed) {
        return rejectedByGroupPolicy({ command, read, facts, denial: active });
    }
    const schedule = readGroupSessionSchedule(stored.value.metadata);
    const refuse = (message: string) =>
        rejected({ command, read, facts, rejectionCode: 'group-mutation-rejected', message });
    if (schedule === null) {
        return refuse('This room is not scheduled.');
    }
    if (facts.internalAuthority === 'guest-booking' && !schedule.guestBooking) {
        return refuse('Guest booking is disabled for this session.');
    }
    if (command.input.action === 'settle-waitlist') {
        return settleScheduledSeats({ command, read, facts, stored, schedule }, command.input);
    }
    if (command.input.actorPrincipalId === null) {
        return refuse('An authenticated account is required.');
    }
    if (command.input.expectedScheduleRevision !== schedule.revision) {
        return refuse('The schedule has changed. Review it again.');
    }
    if (!read.sessionReservations || !read.activeMembers) {
        throw new TypeError('Session changes require complete schedule, actor, reservation and member reads');
    }
    const mutation: GroupSessionMutation = {
        command,
        read,
        facts,
        stored,
        schedule,
        principalId: command.input.actorPrincipalId,
        reservations: read.sessionReservations,
        activeMembers: read.activeMembers
    };
    if (command.input.action === 'start-session') {
        if (!schedule.liveStandby || mutation.principalId !== activeSessionHost({ group: stored.value, schedule, member: read.actorMember, now: facts.attemptAtEpochMs }) || schedule.cancelledAtEpochMs !== null || facts.attemptAtEpochMs < schedule.startsAtEpochMs) {
            return refuse('Only the current host can start an open standby session at its scheduled time.');
        }
        if (schedule.startedAtEpochMs !== undefined) return noOp(command,read,facts);
        const current = mutation.reservations.value;
        const waitlist = (current.waitlist ?? []).filter(row => row.state === 'standby-accepted' && row.expiresAtEpochMs > facts.attemptAtEpochMs);
        const closed = replaceSessionWaitlist(current,waitlist);
        return computeSessionWrite(mutation,{schedule:{...schedule,startedAtEpochMs:facts.attemptAtEpochMs},editsSchedule:true,intentEffects:[],reservations:withPendingTransfers(
            {...command.aggregateRef,...closed},(current.pendingTransfers ?? []).filter(row => transferableSessionPrincipals(closed,facts.attemptAtEpochMs).includes(row.principalId))
        )});
    }
    if (command.input.action === 'enable-seat-alerts' || command.input.action === 'disable-seat-alerts') {
        return changeScheduledAlertConsent(mutation, command.input);
    }
    if (
        command.input.action === 'issue-transfer' || command.input.action === 'redeem-transfer' ||
        command.input.action === 'cancel-transfer'
    ) {
        return computeReservationTransfer(mutation, command.input);
    }
    if (
        (command.input.action === 'reschedule' || command.input.action === 'cancel') && schedule.seriesId !== seriesId
    ) {
        return refuse('Edit a series date through its series preview.');
    }
    return command.input.action === 'reschedule' || command.input.action === 'cancel'
        ? computeOrganizerScheduleChange(mutation)
        : computeAccountReservationChange(mutation);
}

function computeOrganizerScheduleChange(mutation: GroupSessionMutation): GroupMutationComputed {
    const { command, read, facts, stored, schedule, principalId } = mutation;
    const timing = toGroupSessionTiming(schedule, facts.attemptAtEpochMs);
    const action = command.input.action;
    const rejection = stored.value.ownerPrincipalId !== principalId || read.actorMember?.status !== 'active'
        ? 'Only the current organizer may change the schedule.'
        : timing.phase !== 'upcoming' &&
                !(schedule.seriesId && timing.phase === 'cancelled' &&
                    facts.attemptAtEpochMs < timing.lobbyOpensAtEpochMs)
        ? 'The schedule cannot change after the lobby opens.'
        : action === 'reschedule' &&
                (command.input.startsAtEpochMs === null ||
                    command.input.startsAtEpochMs <= facts.attemptAtEpochMs + 600_000)
        ? 'The rescheduled lobby must open in the future.'
        : null;
    if (rejection !== null) {
        return rejected({ command, read, facts, rejectionCode: 'group-mutation-rejected', message: rejection });
    }
    const nextSchedule = {
        ...schedule,
        revision: schedule.revision + 1,
        startsAtEpochMs: command.input.startsAtEpochMs ?? schedule.startsAtEpochMs,
        cancelledAtEpochMs: action === 'cancel' ? facts.attemptAtEpochMs : null
    };
    return computeSessionWrite(mutation, {
        schedule: nextSchedule,
        reservations: {
            ...command.aggregateRef,
            ...(action === 'cancel'
                ? { scheduleRevision: nextSchedule.revision, principalIds: [] }
                : rescheduleReservations({
                    previous: mutation.reservations.value,
                    schedule: nextSchedule,
                    now: facts.attemptAtEpochMs,
                    windows: facts.sessionOfferWindows,
                    cutoffEpochMs: read.lobbyState?.lobby?.value.registration.atEpochMs ?? undefined
                }))
        },
        intentEffects: [],
        editsSchedule: true
    });
}
