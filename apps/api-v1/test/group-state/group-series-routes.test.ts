import { test } from 'bun:test';
import { Hono } from 'hono';
import assert from 'node:assert/strict';
import { registerGroupSeriesRoutes } from '../../src/group-state/register-group-series-routes.ts';
import { createGroupStateRouteAuthSession } from './group-state-route-test-runtime.ts';

test('public series discovery exposes dates while publication checks the application and authenticated organizer', async () => {
    const app = new Hono();
    const readers: string[] = [];
    const unexpected = async (): Promise<never> => {
        throw new Error('Unexpected mutation');
    };
    registerGroupSeriesRoutes(app, {
        requireSession: async () => {
            readers.push('session');
            return createGroupStateRouteAuthSession('player');
        },
        guestBookingByApplication: {},
        readRoom: unexpected,
        nowEpochMs: () => 0,
        series: { read: async () => null, preview: unexpected, readHost: unexpected, mutate: { submit: unexpected } }
    });
    const path = '/api/state/apps/club/workspaces/default/series/morning';
    assert.equal((await app.request(path)).status, 404);
    assert.deepEqual(readers, []);
    const response = await app.request(path + '/requests/publish-series-00000001', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            action: 'publish',
            schedule: { firstDate: '2027-01-01', endDate: '2027-02-01', timeZone: 'Europe/Oslo', localTime: '18:00' },
            displayName: 'Evening games',
            capacity: 8
        })
    });
    assert.equal(response.status, 403);
    assert.deepEqual(readers, []);
});
