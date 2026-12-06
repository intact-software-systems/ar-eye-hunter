import type { RallarCrdtJsonValue } from '@shared/crdt/crdt-types.ts';
import { type DrawingState, drawingDocumentMatches } from '@shared/crdt/dropworks-drawing.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { isGroupSnapshotSessionLive } from '@shared-server/rallar-system/presence/snapshot-presence.ts';
import type { ApiCrdtGroupAuthorizationMember, ApiCrdtGroupAuthorizationSnapshot, AuthorizeCrdtDocumentAccessInput }
    from './create-api-crdt-document-authorizer.ts';

export type DrawingAccess = Readonly<{ kind: 'read' }> | Readonly<{ kind: 'write'; event: { readonly [key: string]: RallarCrdtJsonValue } | undefined }>;

interface DrawingAccessInput {
    readonly snapshot: ApiCrdtGroupAuthorizationSnapshot;
    readonly member: ApiCrdtGroupAuthorizationMember;
    readonly input: AuthorizeCrdtDocumentAccessInput;
    readonly access: DrawingAccess;
    readonly nowEpochMs: number;
    readonly readClosedDrawing: ((room: GroupRef, attempt: number) => Promise<DrawingState | null>) | undefined;
}

export async function allowsDrawingAccess({ snapshot, member, input, access, nowEpochMs, readClosedDrawing }: DrawingAccessInput): Promise<boolean> {
    const room = snapshot.group;
    const attempt = room.metadata?.dropworksDrawingAttempt;
    if (!drawingDocumentMatches(input.document, room, attempt) || room.status !== 'active' ||
        (room.expiresAtEpochMs != null && room.expiresAtEpochMs <= nowEpochMs) ||
        !hasCurrentDrawingSeat(member, input.sessionId, nowEpochMs)) return false;
    if (access.kind === 'read') return true;
    const event = access.event;
    const host = snapshot.members.find(candidate => candidate.principalId === room.ownerPrincipalId && candidate.status === 'active');
    if (!host || !snapshot.activeSessions.some(session =>
        session.principalId === host.principalId && isGroupSnapshotSessionLive(session, nowEpochMs) &&
        hasCurrentDrawingSeat(host, session.sessionId, nowEpochMs))) return false;
    if (!event || event.attempt !== attempt) return false;
    if (event.kind === 'finish' || event.kind === 'undo') return true;
    if (member.principalId !== room.ownerPrincipalId) return false;
    switch (event.kind) {
        case 'activate': {
            if (!Array.isArray(event.seed)) return false;
            if (attempt === 1) return event.seed.every(stroke => stroke && typeof stroke === 'object' && 'owner' in stroke && stroke.owner === member.principalId);
            const prior = await readClosedDrawing?.(input.document.roomRef!, Number(attempt) - 1);
            return !!prior && (event.seed.length === 0 || (!prior.abandoned && jsonEquals(event.seed, prior.strokes)));
        }
        case 'reserve': {
            const player = snapshot.members.find(candidate => candidate.principalId === event.principalId);
            return !!player && player.status === 'active' && player.role !== 'spectator' && typeof event.sessionId === 'string' &&
                hasCurrentDrawingSeat(player, event.sessionId, nowEpochMs) && snapshot.activeSessions.some(session =>
                    session.sessionId === event.sessionId && session.principalId === player.principalId && isGroupSnapshotSessionLive(session, nowEpochMs));
        }
        case 'freeze':
        case 'abandon':
        case 'release':
            return true;
        default:
            return false;
    }
}

export function hasCurrentDrawingSeat(member: ApiCrdtGroupAuthorizationMember, sessionId: string, now: number): boolean {
    const lease = member.guestLease;
    return !lease || (lease.admittedAtEpochMs <= now && now < lease.expiresAtEpochMs &&
        (lease.bookingSessionId === undefined || lease.bookingSessionId === sessionId) &&
        (lease.courtSessionId === undefined || lease.courtSessionId === sessionId));
}
