import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { fenceRuntimeStateEntry } from '../../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE } from '../../auth/persistence/auth-storage-keys.ts';
import type { EventInvitationService } from './event-invitation-service.ts';
import type { EventInvitationRecord } from './event-invitation-store.ts';
import type { InvitationEventAuthority } from './invitation-authority.ts';
import type { InvitationActor } from './invitation-command.ts';
import type { InvitationTarget, InvitationTargetRead } from './invitation-target.ts';

async function readSession(deps: EventInvitationService.Dependencies, actor: InvitationActor, now: number) {
    const session = await deps.authSessions.findSessionBySessionIdEntry(actor.sessionId);
    if (
        !session || session.value.clientId !== actor.principalId || session.value.sessionId !== actor.sessionId ||
        session.value.issuedAtEpochMs > now || session.value.expiresAtEpochMs <= now
    ) {
        return null;
    }
    const guest = session.value.guestRoom;
    if ('groupId' in actor.source ? !guest || !isSameGroupRef(guest, actor.source) : !!guest) {
        return null;
    }
    return fenceRuntimeStateEntry(AUTH_SESSIONS_BY_SESSION_NAMESPACE, session.entry);
}

export function readOrganizerSession(
    deps: EventInvitationService.Dependencies,
    input: { record: EventInvitationRecord; event: InvitationEventAuthority; },
    now: number
) {
    const { record, event } = input;
    return readSession(deps, {
        source: event.guestHosted ? record.lobby : record.sender,
        sessionId: record.organizerSessionId,
        principalId: event.organizer
    }, now);
}

export async function readSessions(
    deps: EventInvitationService.Dependencies,
    target: InvitationTarget,
    input: InvitationTargetRead
) {
    const { actor, now } = target;
    const { record, event } = input;
    const session = await readSession(deps, actor, now);
    if (!session) {
        return null;
    }
    if (!event.guestHosted && actor.sessionId === record.organizerSessionId) {
        return [session];
    }
    const organizer = await readOrganizerSession(deps, input, now);
    return organizer ? [session, organizer] : null;
}
