import { startScheduledGameplay } from '@shared-web/browser/rooms/sessions/start-scheduled-gameplay.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupSessionPreview } from '@shared/api/group-sessions/group-session-schedule.ts';
import { toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@shared-web/browser/api-client-config.ts', () => ({ readApiBaseUrl: () => 'http://api.test' }));

const NOW = 1_900_000_000_000;
const room = { applicationId: 'game', workspaceId: 'default', groupId: 'scheduled' };
const session = { clientId: 'alice', sessionId: 'alice-session', username: 'alice', accessToken: 'test', expiresAtEpochMs: NOW * 2 };
const UNAVAILABLE = { message: 'This scheduled lobby is not available to your account.' };

describe('startScheduledGameplay', () => {
    let preview: GroupSessionPreview;
    let previewStatus: number;
    let startStatus: number;
    let starts: ApiJsonValue[];

    beforeEach(() => {
        preview = createPreview({});
        previewStatus = 200;
        startStatus = 200;
        starts = [];
        vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
            if (init.method !== 'POST') {
                return Response.json(preview, { status: previewStatus });
            }
            starts.push(JSON.parse(String(init.body)) as ApiJsonValue);
            return Response.json({ accepted: true }, { status: startStatus });
        });
    });
    afterEach(() => vi.unstubAllGlobals());

    const start = (isCurrent = () => true) => startScheduledGameplay({ room, session, isCurrent });

    it('starts the session of an open standby whose time has come, at the revision it read', async () => {
        await expect(start()).resolves.toBeUndefined();
        expect(starts).toEqual([{ action: 'start-session', expectedScheduleRevision: 3, startsAtEpochMs: null }]);
    });

    it.each(
        [
            { lobby: 'that no longer exists', status: 404, change: {} },
            { lobby: 'the account cannot enter', status: 200, change: { canEnter: false } },
            { lobby: 'the account only reserved', status: 200, change: { participation: 'reserved' } },
            { lobby: 'of another room', status: 200, change: { roomRef: { ...room, groupId: 'other' } } }
        ] as const
    )('refuses a lobby $lobby, and starts nothing', async ({ status, change }) => {
        previewStatus = status;
        preview = createPreview(change);
        await expect(start()).resolves.toMatchObject(UNAVAILABLE);
        expect(starts).toEqual([]);
    });

    it('refuses before the start time, and starts nothing', async () => {
        preview = createPreview({ schedule: { ...preview.schedule, startsAtEpochMs: NOW + 60_000 } });
        await expect(start()).resolves.toMatchObject({ message: 'Wait until the scheduled start time before starting gameplay.' });
        expect(starts).toEqual([]);
    });

    it('lets the game start, and starts nothing again, once the session has started', async () => {
        preview = createPreview({ schedule: { ...preview.schedule, startedAtEpochMs: NOW - 500 }, standbyOpen: false });
        await expect(start()).resolves.toBeUndefined();
        expect(starts).toEqual([]);
    });

    it('starts nothing for a caller that is no longer current after the read', async () => {
        await expect(start(() => false)).resolves.toBeUndefined();
        expect(starts).toEqual([]);
    });

    it('rejects when the server refuses the session start', async () => {
        startStatus = 400;
        await expect(start()).rejects.toMatchObject({ status: 400 });
    });
});

function createPreview(change: Partial<GroupSessionPreview>): GroupSessionPreview {
    const schedule = change.schedule ?? { revision: 3, liveStandby: true, startsAtEpochMs: NOW - 1_000, cancelledAtEpochMs: null };
    return {
        roomRef: room,
        displayName: 'Friday',
        timing: toGroupSessionTiming(schedule, NOW),
        serverNowEpochMs: NOW,
        maxPlayers: 4,
        availableSeats: 1,
        participation: 'admitted',
        isOrganizer: true,
        canEnter: true,
        canReserve: false,
        admissionDenial: null,
        standbyOpen: true,
        attendance: { checkedIn: 2, awaitingEntry: 0, offered: 0, waiting: 0, nextDeadlineEpochMs: null },
        ...change,
        schedule
    };
}
