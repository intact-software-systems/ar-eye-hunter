import { watchBookingTransfer } from './watch-booking-transfer.mts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { requestJson, type ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';

/** The guest and registered player race different api-v1 writers sharing the same Postgres seat. */
export async function proveScheduledGuestReservations(owner: ProofSession, player: ProofSession): Promise<void> {
    const groups = '/api/state/apps/ar-eye-hunter/workspaces/' + crypto.randomUUID() + '/groups';
    const session = groups + '/pickup/session';
    const guest = session + '/guest';
    const guestSecret = randomBytes(32).toString('hex');
    const startsAtEpochMs = Date.now() + 21 * 86_400_000;
    const command = (path: string) => toApiMutationRequestPath(path, crypto.randomUUID());
    await requestJson(owner.apiBaseUrl, command(groups), { method: 'POST', session: owner, expectedStatus: 201,
        body: { groupId: 'pickup', displayName: 'Upcoming pickup', kind: 'room', joinMode: 'open',
            createdByPrincipalId: owner.clientId, retention: { mode: 'temporary' }, maxMembers: 2,
            scheduledStartAtEpochMs: startsAtEpochMs, guestBooking: true } });
    const decide = (action: 'reserve' | 'withdraw', expectedScheduleRevision: number) => ({
        action, expectedScheduleRevision, startsAtEpochMs: null
    });
    const [accountResult, guestResult] = await Promise.all([
        requestJson(owner.apiBaseUrl, command(session), { method: 'POST', session: player, expectedStatus: [200, 400],
            body: decide('reserve', 1) }),
        requestJson(player.apiBaseUrl, command(guest), { method: 'POST', expectedStatus: [200, 400],
            body: { guestSecret, action: 'reserve', expectedScheduleRevision: 1 } })
    ]);
    const guestWon = guestResult.accepted === true;
    assert.notEqual(accountResult.accepted === true, guestWon);
    const preview = (origin: string) => requestJson(origin, guest + '/preview', { method: 'POST', body: { guestSecret } });
    for (const origin of [owner.apiBaseUrl, player.apiBaseUrl]) {
        const view = await preview(origin);
        assert.equal(view.participation, guestWon ? 'reserved' : 'none');
        assert.equal(view.availableSeats, 0);
        assert.equal(view.canEnter, false);
    }
    if (!guestWon) {
        await requestJson(owner.apiBaseUrl, command(session), { method: 'POST', session: player, body: decide('withdraw', 1) });
        await requestJson(player.apiBaseUrl, command(guest), { method: 'POST', body: { guestSecret, action: 'reserve', expectedScheduleRevision: 1 } });
    }
    await requestJson(owner.apiBaseUrl, command(session), { method: 'POST', session: owner, body: {
        action: 'reschedule', expectedScheduleRevision: 1, startsAtEpochMs: startsAtEpochMs + 3_600_000
    } });
    const revised = await preview(player.apiBaseUrl);
    assert.equal(revised.participation, 'needs-confirmation');
    assert.equal(revised.availableSeats, 0);
    await requestJson(player.apiBaseUrl, command(guest), { method: 'POST', expectedStatus: 400,
        body: { guestSecret, action: 'reserve', expectedScheduleRevision: 1 } });
    await requestJson(player.apiBaseUrl, command(guest), { method: 'POST',
        body: { guestSecret, action: 'reconfirm', expectedScheduleRevision: 2 } });
    assert.equal((await preview(owner.apiBaseUrl)).participation, 'reserved');
    await proveScheduledGuestTransfer(owner, player, groups);
}

async function proveScheduledGuestTransfer(owner: ProofSession, player: ProofSession, groups: string): Promise<void> {
    const guest = groups + '/transfer/session/guest';
    const command = (path: string) => toApiMutationRequestPath(path, crypto.randomUUID());
    const guestSecret = randomBytes(32).toString('hex');
    await requestJson(owner.apiBaseUrl, command(groups), { method: 'POST', session: owner, expectedStatus: 201,
        body: { groupId: 'transfer', displayName: 'Open lobby', kind: 'room', joinMode: 'open',
            createdByPrincipalId: owner.clientId, retention: { mode: 'temporary' }, maxMembers: 2,
            scheduledStartAtEpochMs: Date.now() + 120_000, guestBooking: true } });
    await requestJson(owner.apiBaseUrl, command(guest), { method: 'POST', body: { guestSecret, action: 'reserve', expectedScheduleRevision: 1 } });
    const transferCode = randomBytes(8).toString('hex').slice(0, 12).toUpperCase();
    await requestJson(owner.apiBaseUrl, command(guest), {
        method: 'POST', body: { guestSecret, action: 'issue-transfer', expectedScheduleRevision: 1, transferCode }
    });
    const contenders = [owner.apiBaseUrl, player.apiBaseUrl].map(origin => ({
        origin, path: command(guest), body: { guestSecret: randomBytes(32).toString('hex'), action: 'redeem-transfer',
            expectedScheduleRevision: 1, transferCode }
    }));
    const watches: Awaited<ReturnType<typeof watchBookingTransfer>>[] = [];
    const winners = [];
    try {
        for (const { origin } of contenders) watches.push(await watchBookingTransfer(origin, guest, guestSecret));
        const responses = await Promise.all(contenders.map(({ origin, path, body }) =>
            requestJson(origin, path, { method: 'POST', body, expectedStatus: [200, 400] })));
        winners.push(...contenders.filter((_, index) => responses[index].accepted === true));
        await Promise.all(watches.map(watch => watch.moved));
    } finally {
        watches.forEach(watch => watch.close());
    }
    assert.equal(winners.length, 1);
    const winner = winners[0];
    const replay = await requestJson(player.apiBaseUrl, winner.path, { method: 'POST', body: winner.body });
    assert.equal(replay.accepted, true);
    for (const origin of [owner.apiBaseUrl, player.apiBaseUrl]) {
        const source = await requestJson(origin, guest + '/preview', { method: 'POST', body: { guestSecret } });
        assert.equal(source.participation, 'transferred');
        for (const contender of contenders) {
            const view = await requestJson(origin, guest + '/preview', { method: 'POST', body: { guestSecret: contender.body.guestSecret } });
            assert.equal(view.participation, contender === winner ? 'reserved' : 'none');
            assert.equal(view.availableSeats, 0);
        }
    }
    for (const secret of [guestSecret, ...contenders.filter(contender => contender !== winner).map(contender => contender.body.guestSecret)]) {
        await requestJson(owner.apiBaseUrl, command(guest), { method: 'POST', expectedStatus: [400, 403],
            body: { guestSecret: secret, action: 'claim', expectedScheduleRevision: 1 } });
    }
    const admitted = await requestJson(player.apiBaseUrl, command(guest), { method: 'POST',
        body: { guestSecret: winner.body.guestSecret, action: 'claim', expectedScheduleRevision: 1 } });
    assert.ok(admitted.sessionId);
}
