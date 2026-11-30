import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { RallarSessionSeries } from '@shared-web/browser/rooms/sessions/rallar-session-series.ts';

const scope = { applicationId: 'game', workspaceId: 'club' };
const roomRef = { ...scope, groupId: 'week-1' };
const schedule = { firstDate: '2027-05-01', endDate: '2027-05-10', localTime: '18:00', timeZone: 'Europe/Oslo' };
const edit = { scope: 'date', ordinal: 1, schedule: null } as const;
const occurrence = { ordinal: 1, roomRef, localDate: schedule.firstDate, startsAtEpochMs: 1000, cancelled: false, exception: false };
const view = { seriesId: 'spring', revision: 1, displayName: 'Saturday', capacity: 2, schedule, occurrences: [occurrence] };
afterEach(() => vi.unstubAllGlobals());

it('reads public dates without credentials and rejects a room projected from another workspace', async () => {
    const series = new RallarSessionSeries(scope, 'spring');
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        expect(new Headers(init.headers).has('authorization')).toBe(false);
        return Response.json(view);
    });
    await expect(series.read()).resolves.toEqual(view);
    vi.stubGlobal('fetch', async () => Response.json({ ...view, occurrences: [{ ...occurrence, roomRef: { ...roomRef, workspaceId: 'other' } }] }));
    await expect(series.read()).rejects.toThrow(/scope/i);
});

it('previews affected bookings and confirms exactly the preview the organizer reviewed, keeping the request identity on retry', async () => {
    const preview = { previewId: 'edit-1', changes: [{ ordinal: 1, roomRef, outcome: 'cancel', bookings: 2, before: 1000, after: null }] };
    const requests: { url: string; body: ApiJsonValue }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        requests.push({ url, body: JSON.parse(String(init.body)) });
        if (url.endsWith('/preview')) return Response.json(preview);
        if (requests.length === 2) throw new TypeError('response lost');
        return Response.json({ revision: 2 });
    });
    const session = { clientId: 'coach', sessionId: 'coach-id', username: 'Coach', accessToken: 'test', expiresAtEpochMs: 5000 };
    const series = new RallarSessionSeries(scope, 'spring');
    const reviewed = await series.preview(edit, session);
    expect(reviewed).toEqual(preview);
    const id = crypto.randomUUID();
    const command = { action: 'edit', edit, previewId: reviewed.previewId } as const;
    await expect(series.change(command, id, session)).rejects.toThrow('response lost');
    expect(await series.change(command, id, session)).toBe(2);
    expect(requests[2]).toEqual(requests[1]);
    expect(requests[1].body).toEqual(command);
});
