import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import {
    groupSessionStartRefusal,
    type GroupSessionStartRefusal
} from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { GuestSessionBooking } from './guest-session-booking.ts';
import { scheduledSessionHttpApi } from './scheduled-session-http-api.ts';

interface StartScheduledGameplayInput {
    readonly room: GroupRef;
    readonly session: AuthSession;
    readonly isCurrent: () => boolean;
}

export type ScheduledGameplayRefusal =
    | GroupSessionStartRefusal
    | Readonly<{ code: 'lobby-unavailable'; message: string; }>;

/**
 * A host starting a game also commits the scheduled session start before dispatching the game move. Returns why the
 * session does not start, if it does not; a server that does not answer within 10 s, or fails, throws.
 */
export async function startScheduledGameplay(
    { room, session, isCurrent }: StartScheduledGameplayInput
): Promise<ScheduledGameplayRefusal | undefined> {
    const signal = AbortSignal.timeout(10_000);
    const guest = session.guestRoom ? new GuestSessionBooking(room) : undefined;
    const preview = guest ? await guest.preview(signal) : await scheduledSessionHttpApi.read(room, session, signal);
    if (!isCurrent()) {
        return undefined;
    }
    if (
        !preview || !isSameGroupRef(preview.roomRef, room) || !preview.canEnter || preview.participation !== 'admitted'
    ) {
        return { code: 'lobby-unavailable', message: 'This scheduled lobby is not available to your account.' };
    }
    if (
        preview.schedule.liveStandby && preview.schedule.startedAtEpochMs === undefined && preview.standbyOpen &&
        preview.serverNowEpochMs >= preview.schedule.startsAtEpochMs && preview.attendance
    ) {
        const revision = preview.schedule.revision;
        if (guest) {
            await guest.change('start-session', revision, signal);
        }
        else {
            await scheduledSessionHttpApi.change({
                ref: room,
                session,
                signal,
                request: {
                    action: 'start-session',
                    expectedScheduleRevision: revision,
                    startsAtEpochMs: null,
                    requestId: crypto.randomUUID()
                }
            });
        }
        return undefined;
    }
    return groupSessionStartRefusal(
        { rallarSessionSchedule: { ...preview.schedule } },
        preview.serverNowEpochMs
    ) ?? undefined;
}
