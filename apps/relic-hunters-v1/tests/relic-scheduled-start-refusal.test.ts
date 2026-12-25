// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';

import type { GroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import { toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';

import { createRuntime, RelicRuntimeBackend, stateFor } from './relic-runtime-backend.ts';

const NOW = 1_900_000_000_000;

afterEach(() => vi.unstubAllGlobals());

it.each([
    {
        refusal: 'before its start time',
        startsAtEpochMs: NOW + 60_000,
        text: 'Wait until the scheduled start time before starting gameplay.'
    },
    {
        refusal: 'by the server',
        startsAtEpochMs: NOW - 1_000,
        text: expect.stringMatching(/^API POST .* failed: 400 refused$/)
    }
])('sends no game move when the session start is refused $refusal, and shows why', async ({ startsAtEpochMs, text }) => {
    const { backend, runtime } = await openScheduledExpedition({
        revision: 1,
        liveStandby: true,
        startsAtEpochMs,
        cancelledAtEpochMs: null
    });

    await runtime.getState().startExpedition();

    expect(runtime.getState().error).toEqual(text);
    expect(backend.commands).toEqual([]);
});

/** The page is in a live-standby room; the server answers its session preview and refuses each session start. */
async function openScheduledExpedition(schedule: GroupSessionSchedule) {
    const backend = new RelicRuntimeBackend();
    const state = stateFor('room-1');
    const room = state.currentRoom!;
    const group = { ...room.group, metadata: { ...room.group.metadata, rallarSessionSchedule: { ...schedule } } };
    backend.setRooms({ ...state, currentRoom: { ...room, group } });
    backend.wsDelivery = { state: 'acknowledged', reason: undefined, unanswered: false };
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) =>
        init.method === 'POST'
            ? new Response('refused', { status: 400 })
            : Response.json({
                roomRef: state.currentRoomRef,
                displayName: 'Scheduled expedition',
                schedule,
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
                attendance: { checkedIn: 2, awaitingEntry: 0, offered: 0, waiting: 0, nextDeadlineEpochMs: null }
            }));
    const runtime = createRuntime(backend);
    await runtime.start();
    return { backend, runtime };
}
