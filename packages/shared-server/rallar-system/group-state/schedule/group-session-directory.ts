import { activeSessionHost } from './active-session-host.ts';
import { requireActiveGroup } from '../policy/group-policy-primitives.ts';
import { hasLiveStandbyPlace } from './standby-commitments.ts';
import { priorLobbySeatRoom } from './release-prior-lobby-seat.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { liveStandbyAdmission } from './reservations/live-standby-allocation.ts';
import { sessionAttendance } from './session-attendance.ts';
import {
    readGroupSessionSchedule,
    toGroupSessionTiming,
    type GroupSessionPage,
    type GroupSessionPreview
} from '@shared/api/group-sessions/group-session-schedule.ts';
import { isGroupSpectator } from '@shared/api/group-spectating.ts';
import type { GroupRef, GroupScope } from '@shared/api/group-types.ts';
import { allocateLobbyPlaces } from '@shared/api/room-lobbies/room-lobby-allocation.ts';
import { privateSessionParticipation } from './private-session-participation.ts';

import type { GroupStateRepository } from '../persistence/group-state-repository.ts';
import type { GroupStateMutationExactEntries } from '../persistence/read-exact-group-state-mutation.ts';
import { canUseGroupAdmissionCredentials } from '../policy/can-use-group-admission-credentials.ts';
import { countGroupSessionOccupiedSeats } from './reservations/count-group-session-occupied-seats.ts';

export namespace GroupSessionDirectory {
    export interface Dependencies {
        readonly repository: Pick<GroupStateRepository, 'readMutationExactEntries' | 'listSessionIntentsPage' | 'readStandbySlots' | 'findLobbyCommitmentEntry' | 'findSessionReservationsEntry' | 'findGroupEntry'>;
        readonly now: () => number;
    }
}

/** Current, account-specific read projections; reservation identities never leave this boundary. */
export class GroupSessionDirectory {
    private readonly dependencies: GroupSessionDirectory.Dependencies;

    public constructor(dependencies: GroupSessionDirectory.Dependencies) {
        this.dependencies = dependencies;
    }

    public async read(
        ref: GroupRef,
        principalId: string,
        audience: 'account' | 'guest-booking' = 'account'
    ): Promise<GroupSessionPreview | null> {
        const entries = await this.dependencies.repository.readMutationExactEntries({
            aggregateRef: ref,
            includeGroup: true,
            includeGroupSnapshot: true,
            includeSessionReservations: true,
            includeScheduledLobby: true,
            sessionIntentPrincipalId: principalId,
            includePresenceSummary: true,
            includeLifecyclePolicy: false,
            authSessionId: null,
            requestIds: [],
            memberPrincipalIds: [],
            presenceSessionIds: [],
            admissionPrincipalIds: [],
            publicationGrantPrincipalIds: [],
            topicSubscriptions: [],
            clientSessions: [],
            subscriptionPrincipalIds: []
        });
        const now = this.dependencies.now();
        const preview = toGroupSessionPreview({ ref, principalId, entries, audience, nowEpochMs: now });
        if (!preview?.standbyOpen) return preview;
        const [slots, ordinary] = await Promise.all([
            this.dependencies.repository.readStandbySlots(ref, [principalId]),
            preview.participation === 'standby-offered' ? this.dependencies.repository.findLobbyCommitmentEntry(ref, principalId) : null
        ]);
        const commitment = slots[0]?.stored?.value;
        const isLive = async (room: GroupRef | null | undefined) => {
            if (!room || isSameGroupRef(room, ref)) return null;
            const [group,rows] = await Promise.all([
                this.dependencies.repository.findGroupEntry(room),
                this.dependencies.repository.findSessionReservationsEntry(room)
            ]);
            if (!group || requireActiveGroup(group.value,now)) return null;
            return hasLiveStandbyPlace(rows?.value.waitlist?.find(row => row.principalId === principalId), now) ? room : null;
        };
        const [scheduledSeat, queue] = await Promise.all([isLive(commitment?.seat), isLive(commitment?.queue)]);
        const seat = scheduledSeat ?? (ordinary?.value.seat?.status === 'standby-accepted'
            ? undefined : priorLobbySeatRoom(ordinary?.value, ref, now));
        return { ...preview,
            ...(queue && { previousStandbyRoom: queue }),
            ...(preview.participation === 'standby-offered' && seat && !isSameGroupRef(seat, ref) && { previousSeatRoom: seat })
        };
    }

    public async listForPrincipal(
        scope: GroupScope,
        principalId: string,
        afterKey: string | null
    ): Promise<GroupSessionPage> {
        const page = await this.dependencies.repository.listSessionIntentsPage(scope, principalId, afterKey);
        const sessions: GroupSessionPreview[] = [];
        for (const intent of page.intents) {
            const preview = await this.read({ ...scope, groupId: intent.groupId }, principalId);
            if (preview !== null) {
                sessions.push(preview);
            }
        }
        return { sessions, nextKey: page.nextKey };
    }
}

interface GroupSessionPreviewRead {
    readonly audience: 'account' | 'guest-booking';
    readonly ref: GroupRef;
    readonly principalId: string;
    readonly entries: GroupStateMutationExactEntries;
    readonly nowEpochMs: number;
}

function toGroupSessionPreview(
    { ref, principalId, entries, nowEpochMs, audience }: GroupSessionPreviewRead
): GroupSessionPreview | null {
    const snapshot = entries.groupSnapshot.status === 'read' ? entries.groupSnapshot.snapshot : undefined;
    if (snapshot === undefined || snapshot.group.status !== 'active') {
        return null;
    }
    const schedule = readGroupSessionSchedule(snapshot.group.metadata);
    if (schedule === null || (audience === 'guest-booking' && !schedule.guestBooking)) {
        return null;
    }
    const reservations = entries.sessionReservations?.value;
    if (reservations === undefined || snapshot.group.maxMembers === null) {
        throw new TypeError('Scheduled room preview requires complete capacity and reservation state');
    }
    const timing = toGroupSessionTiming(schedule, nowEpochMs);
    const activePlayers = snapshot.members.filter((member) => member.status === 'active' && !isGroupSpectator(member))
        .map((member) => member.principalId);
    const lobby = entries.scheduledLobby &&
        allocateLobbyPlaces(entries.scheduledLobby, nowEpochMs, entries.scheduledLobby.revision + 1);
    const allocation = {
        maxPlayers: snapshot.group.maxMembers,
        schedule,
        reservations,
        activePlayerPrincipalIds: lobby ? lobby.seats.map((row) => row.principalId) : activePlayers,
        nowEpochMs,
        lobbyPolicy: lobby?.policy
    };
    const standby = liveStandbyAdmission(allocation,principalId);
    const occupied = standby?.occupied ?? countGroupSessionOccupiedSeats(allocation);
    const reserved = reservations.principalIds.includes(principalId);
    const admitted = activePlayers.includes(principalId);
    const expired = timing.phase === 'reservations-expired' || timing.phase === 'cancelled';
    const registrationClosed = Boolean(lobby?.registration.closed && !reserved && !admitted && !standby);
    const availability = canUseGroupAdmissionCredentials({
        snapshot,
        actor: { principalId },
        nowEpochMs,
        guestBooking: audience === 'guest-booking'
    });
    const { seriesHostId: _privateHost, ...publicSchedule } = schedule;
    const attendance = sessionAttendance({
        liveStandby: schedule.liveStandby === true,
        hostId: activeSessionHost(snapshot.group, schedule, snapshot.members.find(member => member.principalId === principalId), nowEpochMs),
        checkedIn: lobby ? lobby.seats.filter(seat => seat.present).length : activePlayers.length,
        reservedAwaitingEntry: reservations.principalIds.filter(id => !activePlayers.includes(id)).length,
        reservationsExpireAt: timing.reservationsExpireAtEpochMs,
        waitlist: reservations.waitlist ?? [], now: nowEpochMs
    }, principalId);
    return {
        ...(attendance && { attendance }),
        ...(standby && {standbyOpen: schedule.startedAtEpochMs === undefined}),
        roomRef: ref,
        displayName: snapshot.group.displayName,
        schedule: publicSchedule,
        timing,
        serverNowEpochMs: nowEpochMs,
        maxPlayers: snapshot.group.maxMembers,
        availableSeats: Math.max(0, snapshot.group.maxMembers - occupied),
        ...privateSessionParticipation({
            principalId,
            reservations,
            transferred: entries.sessionIntent?.value.transferred === true,
            admitted,
            reserved,
            expired,
            nowEpochMs
        }),
        isOrganizer: snapshot.group.ownerPrincipalId === principalId,
        admissionDenial: !availability.allowed
            ? availability.code
            : registrationClosed
            ? 'group-admission-closed'
            : (standby ? !standby.canEnter : !admitted && !(!expired && reserved) && occupied >= snapshot.group.maxMembers)
            ? 'group-full'
            : null,
        canReserve: !standby && !expired && !registrationClosed && availability.allowed &&
            (admitted || reserved || occupied < snapshot.group.maxMembers),
        canEnter: standby ? availability.allowed && standby.canEnter : !registrationClosed && (audience === 'account' || admitted || (reserved && !expired)) &&
            timing.phase !== 'upcoming' && timing.phase !== 'cancelled' && availability.allowed &&
            (admitted || (!expired && reserved) || occupied < snapshot.group.maxMembers)
    };
}
