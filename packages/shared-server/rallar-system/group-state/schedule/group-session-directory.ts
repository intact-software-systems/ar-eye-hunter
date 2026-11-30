import { allocateLobbyPlaces } from '@shared/api/room-lobbies/room-lobby-allocation.ts';
import {
    readGroupSessionSchedule,
    toGroupSessionTiming,
    type GroupSessionPage,
    type GroupSessionPreview
} from '@shared/api/group-sessions/group-session-schedule.ts';
import { isGroupSpectator } from '@shared/api/group-spectating.ts';
import type { GroupRef, GroupScope } from '@shared/api/group-types.ts';

import type { GroupStateRepository } from '../persistence/group-state-repository.ts';
import type { GroupStateMutationExactEntries } from '../persistence/read-exact-group-state-mutation.ts';
import { canUseGroupAdmissionCredentials } from '../policy/group-membership-admission-policy.ts';
import { countGroupSessionOccupiedSeats } from './group-session-reservations.ts';

export namespace GroupSessionDirectory {
    export interface Dependencies {
        readonly repository: Pick<GroupStateRepository, 'readMutationExactEntries' | 'listSessionIntentsPage'>;
        readonly now: () => number;
    }
}

/** Current, account-specific read projections; reservation identities never leave this boundary. */
export class GroupSessionDirectory {
    private readonly dependencies: GroupSessionDirectory.Dependencies;

    public constructor(dependencies: GroupSessionDirectory.Dependencies) {
        this.dependencies = dependencies;
    }

    public async read(ref: GroupRef, principalId: string, audience: 'account' | 'guest-booking' = 'account'): Promise<GroupSessionPreview | null> {
        const entries = await this.dependencies.repository.readMutationExactEntries({
            aggregateRef: ref,
            includeGroup: true,
            includeGroupSnapshot: true,
            includeSessionReservations: true, includeScheduledLobby: true,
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
        return toGroupSessionPreview({ ref, principalId, entries, audience, nowEpochMs: this.dependencies.now() });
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
    const lobby = entries.scheduledLobby && allocateLobbyPlaces(entries.scheduledLobby, nowEpochMs, entries.scheduledLobby.revision + 1);
    const occupied = countGroupSessionOccupiedSeats({
        maxPlayers: snapshot.group.maxMembers,
        schedule,
        reservations,
        activePlayerPrincipalIds: lobby ? lobby.seats.map(row => row.principalId) : activePlayers,
        nowEpochMs
    });
    const waiter = reservations.waitlist?.find(row => row.principalId === principalId);
    const offer = waiter?.state === 'offered' && waiter.expiresAtEpochMs > nowEpochMs ? { revision: waiter.revision, expiresAtEpochMs: waiter.expiresAtEpochMs } : undefined;
    const reconfirmByEpochMs = (waiter?.state === 'reconfirm-waiter' || waiter?.state === 'reconfirm-holder') && waiter.expiresAtEpochMs > nowEpochMs ? waiter.expiresAtEpochMs : undefined;
    const reserved = reservations.principalIds.includes(principalId);
    const admitted = activePlayers.includes(principalId);
    const expired = timing.phase === 'reservations-expired' || timing.phase === 'cancelled';
    const registrationClosed = Boolean(lobby?.registration.closed && !reserved && !admitted);
    const availability = canUseGroupAdmissionCredentials({ snapshot, actor: { principalId }, nowEpochMs, guestBooking: audience === 'guest-booking' });
    const { seriesHostId: _privateHost, ...publicSchedule } = schedule;
    return {
        roomRef: ref,
        displayName: snapshot.group.displayName,
        schedule: publicSchedule,
        timing,
        serverNowEpochMs: nowEpochMs,
        maxPlayers: snapshot.group.maxMembers,
        availableSeats: Math.max(0, snapshot.group.maxMembers - occupied),
        participation: admitted ? 'admitted' : reserved && !expired
            ? 'reserved'
            : entries.sessionIntent?.value.transferred ? 'transferred'
            : !expired && offer ? 'offered' : !expired && reconfirmByEpochMs !== undefined ? 'needs-confirmation'
            : !expired && waiter?.state === 'waiting' && (waiter.eligibleUntilEpochMs ?? Infinity) > nowEpochMs ? 'waiting'
            : waiter?.state === 'offered' || waiter?.state === 'expired' ? 'offer-expired' : 'none',
        ...(!expired && offer && { offer }),
        ...(!expired && reconfirmByEpochMs !== undefined && { reconfirmByEpochMs }),
        isOrganizer: snapshot.group.ownerPrincipalId === principalId,
        admissionDenial: !availability.allowed
            ? availability.code
            : registrationClosed ? 'group-admission-closed'
            : !admitted && !(!expired && reserved) && occupied >= snapshot.group.maxMembers
            ? 'group-full'
            : null,
        canReserve: !expired && !registrationClosed && availability.allowed &&
            (admitted || reserved || occupied < snapshot.group.maxMembers),
        canEnter: !registrationClosed && (audience === 'account' || admitted || (reserved && !expired)) && timing.phase !== 'upcoming' && timing.phase !== 'cancelled' && availability.allowed &&
            (admitted || (!expired && reserved) || occupied < snapshot.group.maxMembers)
    };
}
