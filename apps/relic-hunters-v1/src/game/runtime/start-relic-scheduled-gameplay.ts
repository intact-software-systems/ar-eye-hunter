import { startScheduledGameplay } from '@shared-web/browser/rooms/sessions/start-scheduled-gameplay.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

export interface RelicScheduledGameplayInput {
    readonly room: GroupSnapshot | undefined;
    readonly session: AuthSession;
    isCurrent(): boolean;
}

/** An expedition booked with live standby first settles who plays; any other room starts at once. */
export async function startRelicScheduledGameplay(
    { room, session, isCurrent }: RelicScheduledGameplayInput
): Promise<void> {
    if (room && readGroupSessionSchedule(room.group.metadata)?.liveStandby) {
        await startScheduledGameplay({ room: room.group, session, isCurrent });
    }
}
