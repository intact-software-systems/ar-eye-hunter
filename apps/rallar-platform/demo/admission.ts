import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { findStateGroup } from '@shared-web/browser/state-read/state-snapshot-http-api.ts';
import type { TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { tryRunInIntervals } from '@shared/resilience/try-with-policy.ts';

export function requireDemoSeat(seat: TemporaryGameSeat, role: 'owner' | 'member'): number {
    const current = rallar.rooms.current();
    if (
        !current?.group.expiresAtEpochMs || !isSameGroupRef(current.group, seat.roomRef) ||
        current.group.maxMembers !== 2 ||
        current.group.expiresAtEpochMs - current.group.created.atEpochMs > 300000 ||
        !current.members.some((member) =>
            member.principalId === rallar.session()?.clientId && member.status === 'active' &&
            member.role === role
        )
    ) {
        throw new Error('Unsafe room');
    }
    return current.group.expiresAtEpochMs;
}

export function watchController(
    seat: TemporaryGameSeat,
    signal: AbortSignal,
    update: (status: 'ended' | 'active' | 'offline') => void
) {
    const room = seat.roomRef;
    let generation = 0;
    window.addEventListener('offline', () => {
        generation++;
        update('offline');
    }, { signal });
    async function check() {
        const attempt = generation;
        if (signal.aborted || !navigator.onLine || document.hidden) {
            return;
        }
        try {
            const snapshot = await findStateGroup(room.groupId, room, { signal });
            if (signal.aborted || generation !== attempt) {
                return;
            }
            const peer = snapshot.activeSessions.find((row) => row.sessionId === seat.sessionId);
            if (
                !isSameGroupRef(snapshot.group, room) ||
                !snapshot.members.some((member) =>
                    member.status === 'active' && member.role === 'member' &&
                    member.principalId === rallar.session()?.clientId
                )
            ) {
                update('ended');
                return;
            }
            update(
                peer?.disconnectedAtEpochMs === null && rallar.compareDeadline(peer.expiresAtEpochMs) !== 'at-or-after'
                    ? 'active'
                    : 'offline'
            );
        }
        catch (error) {
            if (signal.aborted || attempt !== generation) {
                return;
            }
            update('offline');
            if (error instanceof ApiHttpError && [401, 403, 404, 410].includes(error.status)) {
                update('ended');
            }
        }
    }
    void tryRunInIntervals({ signal, intervalMsecs: 2500, maxAttempts: 1, retryIntervalMsecs: 0, handler: check })
        .catch(() => {
            if (!signal.aborted) {
                update('ended');
            }
        });
}
