import { playerOffer } from '@shared/api/room-events/room-event-courts.ts';
import { readOrganizerRecovery } from './organizer-recovery/read-organizer-recovery.ts';
import { fenceRuntimeStateEntry } from '../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import { readHandoverPresence } from './read-handover-presence.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { RoomGuestLease } from '@shared/api/room-guests/invitation.ts';
import { isRallarGroupDirectorSessionActive } from '@shared/api/group-director.ts';
import type { GroupMember, GroupRef } from '@shared/api/group-types.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { AuthSessionPersistence } from '../auth/persistence/auth-session-persistence.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE } from '../auth/persistence/auth-storage-keys.ts';
import { GroupMutationAuthorizationError } from '../group-state/group-mutation-authority.ts';
import { isExactlyAdmitted } from '../group-state/mutation/aggregate/group-aggregate-mutation-policy.ts';
import type { GroupStateRepository } from '../group-state/persistence/group-state-repository.ts';
import { GROUPS_NAMESPACE, PRESENCE_ADMISSIONS_NAMESPACE, SESSIONS_NAMESPACE } from '../group-state/persistence/group-state-runtime-namespaces.ts';
import { roomGuestTransportSessionId } from '../auth/credentials/room-guest-credential.ts';
import type { RoomEventMutation, RoomEventActor } from './room-event-command.ts';

export namespace RoomEventAuthority {
    export interface Dependencies {
        readonly groups: GroupStateRepository;
        readonly authSessions: Pick<AuthSessionPersistence, 'findSessionBySessionIdEntry'>;
    }
    export interface Verified {
        readonly fences: readonly RuntimeStateGuardedBatchEffect[];
        readonly audience: readonly string[];
        readonly guestLease?: RoomGuestLease;
    }
}

/** The roster and session that authorized the command are fenced in the event transaction. */
export class RoomEventAuthority {
    private readonly dependencies: RoomEventAuthority.Dependencies;
    private readonly organizers: ReadonlySet<string>;

    private readonly organizersByApplication: Readonly<Record<string, readonly string[]>>;

    constructor(dependencies: RoomEventAuthority.Dependencies, organizers: readonly string[], organizersByApplication: Readonly<Record<string, readonly string[]>> = {}) {
        this.organizersByApplication = organizersByApplication;
        this.dependencies = dependencies;
        this.organizers = new Set(organizers);
    }

    async recovery(event: RoomEvent, now: number, actor?: RoomEventActor) {
        if (!event.organizerRecovery || event.closed || now >= event.closesAt) return null;
        const permitted = new Set([...this.organizers, ...this.applicationOrganizers(event.lobby.applicationId)]);
        return await readOrganizerRecovery({ ...this.dependencies, event, policy: event.organizerRecovery, permitted, now, actor });
    }

    async read(input: RoomEventActor & {lobby: GroupRef; command?: RoomEvent.Command}, event: RoomEvent | null, now: number): Promise<RoomEventAuthority.Verified & { readonly members: readonly GroupMember[] }> {
        const { groups, authSessions } = this.dependencies;
        const [lobby, session] = await Promise.all([
            groups.findGroupEntry(input.lobby), authSessions.findSessionBySessionIdEntry(input.sessionId)
        ]);
        if (!lobby || lobby.value.status !== 'active' || (lobby.value.expiresAtEpochMs !== null && lobby.value.expiresAtEpochMs <= now) ||
            !session || session.value.clientId !== input.principalId || session.value.expiresAtEpochMs <= now ||
            event?.removed.includes(input.principalId)) {
            throw new GroupMutationAuthorizationError('A current lobby membership and session are required.');
        }
        if (event && !await groups.isTemporaryGroupAvailable(lobby.value, now)) {
            throw new GroupMutationAuthorizationError('Event access has ended.');
        }
        const members = await groups.listMembers(input.lobby);
        const active = members.filter(member => member.status === 'active' && (!member.guestLease || roomGuestAccessMode(lobby.value, member, now) === 'room'));
        const audience = active.map(member => member.principalId);
        const actor = active.find(member => member.principalId === input.principalId);
        if (!actor) throw new GroupMutationAuthorizationError('Event lobby access has ended.');
        const command = input.command;
        if ((command?.action === 'issue-transfer' || command?.action === 'cancel-transfer') && (!actor.guestLease || actor.guestLease.temporaryManager)) {
            throw new GroupMutationAuthorizationError('A current guest membership is required.');
        }
        const permitted = this.canOrganize(input.lobby.applicationId, input.principalId);
        if (command?.action === 'create' && (session.value.guestRoom || lobby.value.ownerPrincipalId !== input.principalId ||
            !permitted)) {
            throw new GroupMutationAuthorizationError('Configured organizer permission and control of the lobby are required.');
        }
        if (command?.action === 'propose' && command.players.some(player => !audience.includes(player) || event?.removed.includes(player))) {
            throw new GroupMutationAuthorizationError('A party can invite only current event players.');
        }
        if (command?.action === 'set-organizer-successors') {
            const candidates = [command.replacementId, command.deputyId].filter(id => id !== null);
            if (!event?.organizerRecovery || event.organizerId !== input.principalId || new Set(candidates).size !== candidates.length ||
                candidates.some(id => id === input.principalId || !audience.includes(id) || event.removed.includes(id) ||
                    (!event.guestHosted && !this.canOrganize(input.lobby.applicationId, id)))) {
                throw new GroupMutationAuthorizationError('Only the organizer may designate distinct eligible participants.');
            }
        }
        const fences = [fenceRuntimeStateEntry(GROUPS_NAMESPACE, lobby.entry), fenceRuntimeStateEntry(AUTH_SESSIONS_BY_SESSION_NAMESPACE, session.entry)];
        if (command?.action === 'offer-handover' || command?.action === 'accept-handover') {
            const offering = command.action === 'offer-handover';
            const recipientId = offering ? command.recipientId : input.principalId;
            const recipient = active.find(member => member.principalId === recipientId);
            if (!event || !recipient || (!event.guestHosted && (recipient.guestLease || !this.canOrganize(input.lobby.applicationId, recipientId))) ||
                (offering ? event.organizerId !== input.principalId : event.handover?.recipientId !== input.principalId)) {
                throw new GroupMutationAuthorizationError('Handover requires an eligible event organizer.');
            }
            fences.push(...await readHandoverPresence({ ...this.dependencies, event, recipientId, now, acceptingSession: offering ? undefined : input.sessionId }));
        }
        if (command?.action === 'release' && input.principalId !== event?.organizerId) {
            const court = { ...input.lobby, groupId: command.groupId };
            if (!event?.courts.some(candidate => candidate.groupId === court.groupId) ||
                (session.value.guestRoom && !isSameGroupRef(session.value.guestRoom, court))) {
                throw new GroupMutationAuthorizationError('Release requires the assigned court director.');
            }
            fences.push(...await this.directorFences(court, input, now));
        }
        else if (session.value.guestRoom && !isSameGroupRef(input.lobby, session.value.guestRoom)) {
            const assignment = event && playerOffer(event, input.principalId);
            if ((!event?.guestHosted && command && command.action !== 'accept-handover' && command.action !== 'claim-organizer') || !assignment || assignment.deadline !== null ||
                !isSameGroupRef(session.value.guestRoom, { ...input.lobby, groupId: assignment.groupId })) {
                throw new GroupMutationAuthorizationError('This guest credential belongs to another room.');
            }
            const court = session.value.guestRoom;
            const group = await groups.findGroupEntry(court);
            const member = await groups.findMember({ ...court, principalId: input.principalId });
            if (!group || !member || member.guestLease?.courtSessionId !== input.sessionId ||
                roomGuestAccessMode(group.value, member, now) !== 'room') {
                throw new GroupMutationAuthorizationError('The current claimed court credential is required.');
            }
            fences.push(fenceRuntimeStateEntry(GROUPS_NAMESPACE, group.entry));
        }
        return { fences, audience, members: active, guestLease: actor.guestLease };
    }

    async readMutation(input: RoomEventMutation, event: RoomEvent | null, now: number): Promise<RoomEventAuthority.Verified> {
        if (input.command.action !== 'redeem-transfer') return await this.read(input, event, now);
        const digest = input.command.transferDigest;
        const source = event?.guestTransfers?.find(candidate => candidate.digest === digest && candidate.expiresAtEpochMs > now);
        if (!event || !source || !input.guestTransport || input.guestTransport.sessionId !== input.sessionId ||
            input.sessionId !== await roomGuestTransportSessionId(input.principalId)) {
            throw new GroupMutationAuthorizationError('Event transfer unavailable.');
        }
        const previous = await this.read({ lobby: input.lobby, principalId: source.principalId,
            sessionId: await roomGuestTransportSessionId(source.principalId) }, event, now);
        if (!previous.guestLease || previous.guestLease.temporaryManager) {
            throw new GroupMutationAuthorizationError('Event transfer unavailable.');
        }
        return { fences: previous.fences, audience: [...new Set([...previous.audience, input.principalId])], guestLease: previous.guestLease };
    }

    private applicationOrganizers(applicationId: string): readonly string[] {
        return Object.hasOwn(this.organizersByApplication, applicationId) ? this.organizersByApplication[applicationId] : [];
    }

    private canOrganize(applicationId: string, principalId: string): boolean {
        return this.organizers.has(principalId) || this.applicationOrganizers(applicationId).includes(principalId);
    }

    private async directorFences(court: GroupRef, actor: RoomEventActor, now: number): Promise<RuntimeStateGuardedBatchEffect[]> {
        const groups = this.dependencies.groups;
        const [group, presence, admission, member] = await Promise.all([groups.findGroupEntry(court),
            groups.findPresenceEntry({ ...court, sessionId: actor.sessionId }), groups.findPresenceAdmissionEntry({ ...court, principalId: actor.principalId }),
            groups.findMember({ ...court, principalId: actor.principalId })]);
        const director = readRallarGroupDirectorAppointment(group?.value.metadata);
        if (!group || group.value.status !== 'active' || director?.principalId !== actor.principalId || director.sessionId !== actor.sessionId ||
            !presence || !admission || !member || presence.value.disconnectedAtEpochMs !== null ||
            !isRallarGroupDirectorSessionActive({ group: group.value, members: [member], activeSessions: [presence.value] }, director, now) ||
            presence.value.principalId !== actor.principalId || !isExactlyAdmitted(admission.value, presence.value)) {
            throw new GroupMutationAuthorizationError('A current court director and live appointment are required to release the court.');
        }
        return [fenceRuntimeStateEntry(GROUPS_NAMESPACE, group.entry), fenceRuntimeStateEntry(SESSIONS_NAMESPACE, presence.entry), fenceRuntimeStateEntry(PRESENCE_ADMISSIONS_NAMESPACE, admission.entry)];
    }
}
