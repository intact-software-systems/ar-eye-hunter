import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { CommandCancelledError } from '@shared/cache/Command.ts';

export interface RoomSessionFence {
    readonly session: AuthSession;
    assertCurrent(context?: ApiMiddleware): void;
}

/** A room operation remains owned by the principal and session that started it. */
export function captureRoomSession(
    requireSession: () => AuthSession,
    signal: AbortSignal | undefined
): RoomSessionFence {
    return toRoomSessionFence({ session: requireSession(), requireSession, signal });
}

export interface ToRoomSessionFenceInput {
    /** The session the operation belongs to, captured when it started. */
    readonly session: AuthSession;
    readonly requireSession: () => AuthSession;
    /** The abort that cancels the operation; undefined for a step that must run after it, as a relay's departure does. */
    readonly signal: AbortSignal | undefined;
}

/** The fence over an operation's captured session: it stays owned by that principal and session. */
export function toRoomSessionFence({ session, requireSession, signal }: ToRoomSessionFenceInput): RoomSessionFence {
    const { clientId, sessionId } = session;
    const isCurrent = (candidate: AuthSession) => candidate.clientId === clientId && candidate.sessionId === sessionId;
    return {
        session,
        assertCurrent: (context) => {
            if (signal?.aborted || context?.serverTime.readWindow().left !== undefined) {
                throw new CommandCancelledError();
            }
            if (
                !isCurrent(requireSession()) ||
                (context && !isCurrent(context.session))
            ) {
                throw new DOMException('Room operation belongs to an obsolete session', 'AbortError');
            }
        }
    };
}
