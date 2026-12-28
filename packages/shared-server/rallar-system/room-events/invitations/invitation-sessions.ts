import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { fenceRuntimeStateEntry } from '../../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE } from '../../auth/persistence/auth-storage-keys.ts';
import type { EventInvitationService } from './event-invitation-service.ts';
import type { InvitationActor } from './invitation-command.ts';
import type { InvitationTarget, InvitationTargetRead } from './invitation-target.ts';

interface InvitationSession {
    readonly fence: RuntimeStateGuardedBatchEffect;
    readonly expiresAtEpochMs: number;
}

export async function readInvitationSession(
    deps: EventInvitationService.Dependencies,
    actor: InvitationActor,
    now: number
): Promise<InvitationSession | null> {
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
    return {
        fence: fenceRuntimeStateEntry(AUTH_SESSIONS_BY_SESSION_NAMESPACE, session.entry),
        expiresAtEpochMs: session.value.expiresAtEpochMs
    };
}

export function readOrganizerSession(
    deps: EventInvitationService.Dependencies,
    input: Pick<InvitationTargetRead, 'record' | 'event'>,
    now: number
) {
    const { record, event } = input;
    return readInvitationSession(deps, {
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
    const session = await readInvitationSession(deps, actor, now);
    if (!session) {
        return null;
    }
    if (!event.guestHosted && actor.sessionId === record.organizerSessionId) {
        return [session];
    }
    const organizer = await readOrganizerSession(deps, input, now);
    return organizer ? [session, organizer] : null;
}
