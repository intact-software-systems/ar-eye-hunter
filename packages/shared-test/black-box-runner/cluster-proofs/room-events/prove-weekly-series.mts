import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { decodeSeriesPreview, decodeSeriesView } from '@shared/api/group-sessions/decode-session-series-view.ts';
import { requestJson, type ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';

/** A season link points to independently bookable dates on either API node. */
export async function proveWeeklySeries(owner: ProofSession, visitor: ProofSession): Promise<void> {
    const scope = '/api/state/apps/ar-eye-hunter/workspaces/' + crypto.randomUUID();
    const series = scope + '/series/season';
    const future = Date.now() + 14 * 86_400_000;
    const localDate = (offset: number) => new Date(future + offset * 86_400_000).toISOString().slice(0, 10);
    const weekly = { firstDate: localDate(0), endDate: localDate(14), localTime: '18:00', timeZone: 'Europe/Oslo' };
    const command = (resource: string) => toApiMutationRequestPath(resource, crypto.randomUUID());
    const createPath = command(series);
    const publish = { action: 'publish', capacity: 3, displayName: 'Season', schedule: weekly };
    const send = (origin: string, path: string, body: object) => requestJson(origin, path, { method: 'POST', session: owner, body });
    const created = await send(owner.apiBaseUrl, createPath, publish);
    assert.deepEqual(await send(visitor.apiBaseUrl, createPath, publish), created);
    const initial = decodeSeriesView(await requestJson(visitor.apiBaseUrl, series, { method: 'GET' }));
    assert.equal(initial.occurrences.length, 3);
    const guestSecret = randomBytes(32).toString('hex');
    const guest = (index: number) => scope + '/groups/' + initial.occurrences[index]!.roomRef.groupId + '/session/guest';
    for (const i of [0, 1]) {
        await requestJson(visitor.apiBaseUrl, command(guest(i)), { method: 'POST', body: { action: 'reserve', guestSecret, expectedScheduleRevision: 1 } });
    }
    const move = { scope: 'date', ordinal: 2, schedule: { ...weekly, firstDate: localDate(8), endDate: localDate(8) } };
    const preview = decodeSeriesPreview(await send(owner.apiBaseUrl, series + '/preview', move));
    assert.equal(preview.changes[0]?.bookings, 1);
    await requestJson(visitor.apiBaseUrl, series + '/preview', { method: 'POST', session: visitor, body: move, expectedStatus: 403 });
    const confirmPath = command(series);
    const edit = { action: 'edit', edit: move, previewId: preview.previewId };
    const changed = await send(visitor.apiBaseUrl, confirmPath, edit);
    assert.deepEqual(await send(owner.apiBaseUrl, confirmPath, edit), changed);
    const shorten = { scope: 'future', ordinal: 1, schedule: { ...weekly, endDate: localDate(7) } };
    const shortened = decodeSeriesPreview(await send(visitor.apiBaseUrl, series + '/preview', shorten));
    assert.deepEqual(shortened.changes.map(item => item.outcome), ['unchanged', 'exception', 'cancel']);
    await send(owner.apiBaseUrl, command(series), { action: 'edit', edit: shorten, previewId: shortened.previewId });
    for (const origin of [owner.apiBaseUrl, visitor.apiBaseUrl]) {
        const view = decodeSeriesView(await requestJson(origin, series, { method: 'GET' }));
        assert.deepEqual(view.occurrences.map(item => item.roomRef), initial.occurrences.map(item => item.roomRef));
        assert.equal(view.occurrences[1]!.localDate, localDate(8));
        assert.equal(view.occurrences[2]!.cancelled, true);
        const privateDate = (i: number) => requestJson(origin, guest(i) + '/preview', { method: 'POST', body: { guestSecret } });
        assert.equal((await privateDate(0)).participation, 'reserved');
        assert.equal((await privateDate(1)).participation, 'needs-confirmation');
    }
}
