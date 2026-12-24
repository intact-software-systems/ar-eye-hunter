import { decodeGroupSessionPreview } from '@shared/api/group-sessions/decode-group-session-preview.ts';
import { decodeSeriesPreview, decodeSeriesView } from '@shared/api/group-sessions/decode-session-series-view.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { requestJson, type ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';

interface ConfirmSeriesEdit {
    readonly node: string;
    readonly path: string;
    readonly previewId: string;
    readonly expectedStatus?: number | number[];
}

/** A season link crosses nodes. Retrying an old preview or a confirmed edit cannot release a second seat. */
export async function proveWeeklySessionSeries(owner: ProofSession, visitor: ProofSession): Promise<void> {
    const first = owner.apiBaseUrl;
    const second = visitor.apiBaseUrl;
    const scope = '/api/state/apps/ar-eye-hunter/workspaces/' + crypto.randomUUID();
    const series = scope + '/series/evenings';
    const request = (path: string) => toApiMutationRequestPath(path, crypto.randomUUID());
    const today = Date.now();
    const date = (days: number) => new Date(today + days * 86_400_000).toISOString().slice(0, 10);
    const schedule = { firstDate: date(13), endDate: date(27), localTime: '18:00', timeZone: 'UTC' };
    const publication = request(series);
    const publish = {
        method: 'POST',
        session: owner,
        body: { action: 'publish', schedule, capacity: 2, displayName: 'Evening games' }
    };
    assert.deepEqual(await requestJson(first, publication, publish), await requestJson(second, publication, publish));
    const dates = decodeSeriesView(await requestJson(second, series, { method: 'GET' })).occurrences;
    assert.equal(dates.length, 3);
    const [firstDate, secondDate] = dates;
    assert.ok(firstDate && secondDate);
    const guest = scope + '/groups/' + firstDate.roomRef.groupId + '/session/guest';
    const guestSecret = randomBytes(32).toString('hex');
    const endDate = date(21);
    const edit = {
        scope: 'date',
        ordinal: 1,
        schedule: {
            firstDate: endDate,
            endDate,
            localTime: '23:30',
            timeZone: 'America/Puerto_Rico'
        }
    };
    const preview = async () =>
        decodeSeriesPreview(
            await requestJson(first, series + '/preview', { session: owner, method: 'POST', body: edit })
        );
    const old = await preview();
    await requestJson(second, request(guest), {
        method: 'POST',
        body: { action: 'reserve', expectedScheduleRevision: 1, guestSecret }
    });
    const confirm = ({ node, path, previewId, expectedStatus = 200 }: ConfirmSeriesEdit) =>
        requestJson(node, path, {
            method: 'POST',
            session: owner,
            expectedStatus,
            body: { action: 'edit', edit, previewId }
        });
    await confirm({ node: second, path: request(series), previewId: old.previewId, expectedStatus: [400, 409] });
    const reviewed = await preview();
    assert.equal(reviewed.changes[0]?.bookings, 1);
    const id = request(series);
    const accepted = await confirm({ node: first, path: id, previewId: reviewed.previewId });
    assert.deepEqual(await confirm({ node: second, path: id, previewId: reviewed.previewId }), accepted);
    const current = decodeSeriesView(await requestJson(second, series, { method: 'GET' }));
    assert.deepEqual(current.occurrences[0]?.roomRef, firstDate.roomRef);
    assert.equal(current.occurrences[0]?.localDate, endDate);
    assert.equal(new Date(current.occurrences[0]!.startsAtEpochMs).toISOString(), date(22) + 'T03:30:00.000Z');
    assert.deepEqual(current.occurrences[1], secondDate);
    const seat = await requestJson(second, guest + '/preview', { method: 'POST', body: { guestSecret } });
    assert.equal(seat.participation, 'needs-confirmation');
    assert.equal(seat.availableSeats, 0);
    const shorten = { scope: 'future', ordinal: 1, schedule: { ...schedule, endDate } };
    const shortened = decodeSeriesPreview(
        await requestJson(second, series + '/preview', { method: 'POST', session: owner, body: shorten })
    );
    assert.deepEqual(shortened.changes.map((change) => change.outcome), ['cancel', 'unchanged', 'cancel']);
    assert.equal(shortened.changes[0]?.bookings, 1);
    await requestJson(first, request(series), {
        method: 'POST',
        session: owner,
        body: { action: 'edit', edit: shorten, previewId: shortened.previewId }
    });
    const remaining = decodeSeriesView(await requestJson(second, series, { method: 'GET' }));
    assert.equal(remaining.occurrences[0]?.cancelled, true);
    assert.deepEqual(remaining.occurrences[1], secondDate);
    const cancelledSeat = decodeGroupSessionPreview(
        await requestJson(second, guest + '/preview', { method: 'POST', body: { guestSecret } })
    );
    assert.equal(cancelledSeat.timing.phase, 'cancelled');
    assert.equal(cancelledSeat.participation, 'none');
    assert.equal(remaining.occurrences[2]?.cancelled, true);

    const nextReview = decodeSeriesPreview(
        await requestJson(first, series + '/preview', { method: 'POST', session: owner, body: shorten })
    );
    assert.equal(nextReview.changes[0]?.after, null);
    assert.equal(nextReview.changes[0]?.bookings, 0);
    await requestJson(second, request(series), {
        method: 'POST',
        session: owner,
        body: { action: 'edit', edit: shorten, previewId: nextReview.previewId }
    });
    const afterNewEdit = decodeSeriesView(await requestJson(first, series, { method: 'GET' }));
    assert.equal(afterNewEdit.revision, remaining.revision + 1);
    assert.deepEqual(afterNewEdit.occurrences, remaining.occurrences);
    const roomAfterNewEdit = decodeGroupSessionPreview(
        await requestJson(first, guest + '/preview', { method: 'POST', body: { guestSecret } })
    );
    assert.equal(roomAfterNewEdit.timing.phase, 'cancelled');
    assert.equal(roomAfterNewEdit.participation, 'none');
}
