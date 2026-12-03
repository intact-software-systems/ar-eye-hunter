import { isLiveRoomSession } from '@shared/api/group-presence/is-live-room-session.ts';
import { resolvePublicationKey } from '@shared/api/group-presence/resolve-publication-key.ts';
import type { GroupPresenceSession, GroupSnapshot } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { TransportFaultRewrite } from '@shared/transport-faults/transport-fault-port.ts';

import type { AlmFaultRewrite } from './decode-alm-fault-rewrite.ts';

export interface ResolveAlmFaultRewriteInput {
    readonly rewrite: AlmFaultRewrite;
    /** Undefined while the page holds no snapshot of the room. */
    readonly snapshot: GroupSnapshot | undefined;
    readonly nowMs: number;
}

/**
 * A forged sender is a real member: the principal's one live session in the page's room snapshot, and, for a forgery
 * that keeps the signature, the key that session registered, so a receiver finds the key and refuses the frame only for
 * its signature. An unsigned forgery carries no proof, so it names the session alone.
 */
export function resolveAlmFaultRewrite(
    input: ResolveAlmFaultRewriteInput
): Either<string, TransportFaultRewrite> {
    const { rewrite, snapshot, nowMs } = input;
    if (rewrite === 'strip-proof') {
        return Either.ofRight({ kind: 'strip-proof' });
    }
    if (snapshot === undefined) {
        return Either.ofLeft('the page holds no snapshot of the room');
    }
    if ('forgeUnsignedSender' in rewrite) {
        return resolveLiveSession(snapshot, rewrite.forgeUnsignedSender.principal, nowMs)
            .mapRight((session): TransportFaultRewrite => ({
                kind: 'forge-unsigned-sender',
                senderId: session.sessionId
            }));
    }
    const { principal } = rewrite.forgeSender;
    return resolveLiveSession(snapshot, principal, nowMs).flatMap<string, TransportFaultRewrite>(
        (detail) => Either.ofLeft(detail),
        (session) => {
            const key = resolvePublicationKey(snapshot, session.sessionId, nowMs);
            return key === null
                ? Either.ofLeft(`session ${session.sessionId} of ${principal} registered no publication key`)
                : Either.ofRight({ kind: 'forge-sender', senderId: session.sessionId, keyId: key.keyId });
        }
    );
}

function resolveLiveSession(
    snapshot: GroupSnapshot,
    principal: string,
    nowMs: number
): Either<string, GroupPresenceSession> {
    const sessions = snapshot.activeSessions.filter((session) =>
        session.principalId === principal && isLiveRoomSession(session, nowMs)
    );
    const [session] = sessions;
    return sessions.length !== 1 || session === undefined
        ? Either.ofLeft(`the room holds ${sessions.length} live sessions of ${principal}, not exactly one`)
        : Either.ofRight(session);
}
