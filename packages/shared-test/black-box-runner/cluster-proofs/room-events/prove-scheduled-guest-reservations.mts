import { decodeGroupSessionPreview } from '@shared/api/group-sessions/decode-group-session-preview.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { requestJson, type ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import { watchBookingTransfer } from './watch-booking-transfer.mts';

/** The guest and registered player race different api-v1 writers sharing the same Postgres seat. */
export async function proveScheduledGuestReservations(owner: ProofSession, player: ProofSession): Promise<void> {
    const groups = '/api/state/apps/ar-eye-hunter/workspaces/' + crypto.randomUUID() + '/groups';
    await proveStandbySeatSwitch(owner, player, groups);
    const session = groups + '/pickup/session';
    const guest = session + '/guest';
    const guestSecret = randomBytes(32).toString('hex');
    const startsAtEpochMs = Date.now() + 21 * 86_400_000;
    const command = (path: string) => toApiMutationRequestPath(path, crypto.randomUUID());
    await requestJson(owner.apiBaseUrl, command(groups), {
        method: 'POST',
        session: owner,
        expectedStatus: 201,
        body: {
            groupId: 'pickup',
            displayName: 'Upcoming pickup',
            kind: 'room',
            joinMode: 'open',
            createdByPrincipalId: owner.clientId,
            retention: { mode: 'temporary' },
            maxMembers: 2,
            scheduledStartAtEpochMs: startsAtEpochMs,
            guestBooking: true
        }
    });
    const decide = (action: 'reserve' | 'withdraw', expectedScheduleRevision: number) => ({
        action,
        expectedScheduleRevision,
        startsAtEpochMs: null
    });
    const [accountResult, guestResult] = await Promise.all([
        requestJson(owner.apiBaseUrl, command(session), {
            method: 'POST',
            session: player,
            expectedStatus: [200, 400],
            body: decide('reserve', 1)
        }),
        requestJson(player.apiBaseUrl, command(guest), {
            method: 'POST',
            expectedStatus: [200, 400],
            body: { guestSecret, action: 'reserve', expectedScheduleRevision: 1 }
        })
    ]);
    const guestWon = guestResult.accepted === true;
    assert.notEqual(accountResult.accepted === true, guestWon);
    const preview = (origin: string) =>
        requestJson(origin, guest + '/preview', { method: 'POST', body: { guestSecret } });
    for (const origin of [owner.apiBaseUrl, player.apiBaseUrl]) {
        const view = await preview(origin);
        assert.equal(view.participation, guestWon ? 'reserved' : 'none');
        assert.equal(view.availableSeats, 0);
        assert.equal(view.canEnter, false);
    }
    if (!guestWon) {
        await requestJson(owner.apiBaseUrl, command(session), {
            method: 'POST',
            session: player,
            body: decide('withdraw', 1)
        });
        await requestJson(player.apiBaseUrl, command(guest), {
            method: 'POST',
            body: { guestSecret, action: 'reserve', expectedScheduleRevision: 1 }
        });
    }
    await requestJson(owner.apiBaseUrl, command(session), {
        method: 'POST',
        session: owner,
        body: {
            action: 'reschedule',
            expectedScheduleRevision: 1,
            startsAtEpochMs: startsAtEpochMs + 3_600_000
        }
    });
    const revised = await preview(player.apiBaseUrl);
    assert.equal(revised.participation, 'needs-confirmation');
    assert.equal(revised.availableSeats, 0);
    await requestJson(player.apiBaseUrl, command(guest), {
        method: 'POST',
        expectedStatus: 400,
        body: { guestSecret, action: 'reserve', expectedScheduleRevision: 1 }
    });
    await requestJson(player.apiBaseUrl, command(guest), {
        method: 'POST',
        body: { guestSecret, action: 'reconfirm', expectedScheduleRevision: 2 }
    });
    assert.equal((await preview(owner.apiBaseUrl)).participation, 'reserved');
    await proveScheduledGuestTransfer({ owner, player, groups, place: 'reservation' });
    await proveScheduledGuestTransfer({ owner, player, groups, place: 'standby' });
}

interface ScheduledGuestTransferProof {
    readonly owner: ProofSession;
    readonly player: ProofSession;
    readonly groups: string;
    readonly place: 'reservation' | 'standby';
}

async function proveScheduledGuestTransfer(
    { owner, player, groups, place }: ScheduledGuestTransferProof
): Promise<void> {
    const groupId = 'transfer-' + place;
    const guest = groups + '/' + groupId + '/session/guest';
    const command = (path: string) => toApiMutationRequestPath(path, crypto.randomUUID());
    const guestSecret = randomBytes(32).toString('hex');
    await requestJson(owner.apiBaseUrl, command(groups), {
        method: 'POST',
        session: owner,
        expectedStatus: 201,
        body: {
            groupId,
            displayName: 'Open lobby',
            kind: 'room',
            joinMode: 'open',
            createdByPrincipalId: owner.clientId,
            retention: { mode: 'temporary' },
            maxMembers: 2,
            scheduledStartAtEpochMs: Date.now() + 120_000,
            guestBooking: true,
            ...(place === 'standby' && { liveStandby: true })
        }
    });
    const preview = async (origin: string, secret: string) =>
        decodeGroupSessionPreview(
            await requestJson(origin, guest + '/preview', { method: 'POST', body: { guestSecret: secret } })
        );
    const decide = (action: string, fields = {}) =>
        requestJson(owner.apiBaseUrl, command(guest), {
            method: 'POST',
            body: { guestSecret, expectedScheduleRevision: 1, action, ...fields }
        });
    let entryDeadline: number | undefined;
    if (place === 'standby') {
        await decide('confirm-standby');
        const offered = await preview(player.apiBaseUrl, guestSecret);
        assert.ok(offered.offer);
        await decide('accept-standby', { offerRevision: offered.offer.revision });
        entryDeadline = (await preview(player.apiBaseUrl, guestSecret)).entryByEpochMs;
        assert.ok(entryDeadline && entryDeadline > Date.now());
    }
    else {
        await decide('reserve');
    }
    const transferCode = randomBytes(8).toString('hex').slice(0, 12).toUpperCase();
    await requestJson(owner.apiBaseUrl, command(guest), {
        method: 'POST',
        body: { guestSecret, action: 'issue-transfer', expectedScheduleRevision: 1, transferCode }
    });
    const contenders = [owner.apiBaseUrl, player.apiBaseUrl].map((origin) => ({
        origin,
        path: command(guest),
        body: {
            guestSecret: randomBytes(32).toString('hex'),
            action: 'redeem-transfer',
            expectedScheduleRevision: 1,
            transferCode
        }
    }));
    const watches: Awaited<ReturnType<typeof watchBookingTransfer>>[] = [];
    const winners = [];
    try {
        for (const { origin } of contenders) {
            watches.push(await watchBookingTransfer(origin, guest, guestSecret));
        }
        const responses = await Promise.all(
            contenders.map(({ origin, path, body }) =>
                requestJson(origin, path, { method: 'POST', body, expectedStatus: [200, 400] })
            )
        );
        winners.push(...contenders.filter((_, index) => responses[index].accepted === true));
        await Promise.all(watches.map((watch) => watch.moved));
    }
    finally {
        watches.forEach((watch) => watch.close());
    }
    assert.equal(winners.length, 1);
    const winner = winners[0];
    const replay = await requestJson(player.apiBaseUrl, winner.path, { method: 'POST', body: winner.body });
    assert.equal(replay.accepted, true);
    for (const origin of [owner.apiBaseUrl, player.apiBaseUrl]) {
        const source = await requestJson(origin, guest + '/preview', { method: 'POST', body: { guestSecret } });
        assert.equal(source.participation, 'transferred');
        for (const contender of contenders) {
            const view = await requestJson(origin, guest + '/preview', {
                method: 'POST',
                body: { guestSecret: contender.body.guestSecret }
            });
            assert.equal(
                view.participation,
                contender === winner ? (place === 'standby' ? 'standby-accepted' : 'reserved') : 'none'
            );
            if (contender === winner) {
                assert.equal(view.entryByEpochMs, entryDeadline);
            }
            assert.equal(view.availableSeats, 0);
        }
    }
    for (
        const secret of [
            guestSecret,
            ...contenders.filter((contender) => contender !== winner).map((contender) => contender.body.guestSecret)
        ]
    ) {
        await requestJson(owner.apiBaseUrl, command(guest), {
            method: 'POST',
            expectedStatus: [400, 403],
            body: { guestSecret: secret, action: 'claim', expectedScheduleRevision: 1 }
        });
    }
    const admitted = await requestJson(player.apiBaseUrl, command(guest), {
        method: 'POST',
        body: { guestSecret: winner.body.guestSecret, action: 'claim', expectedScheduleRevision: 1 }
    });
    assert.ok(admitted.sessionId);
}

/** Moving a walk-in to another court must offer the source seat to its oldest standby guest immediately. */
async function proveStandbySeatSwitch(owner: ProofSession, player: ProofSession, groups: string): Promise<void> {
    const source = groups + '/standby-source';
    const target = groups + '/standby-target';
    const command = (path: string) => toApiMutationRequestPath(path, crypto.randomUUID());
    const scheduledStartAtEpochMs = Date.now() + 120_000;
    for (const groupId of ['standby-source', 'standby-target']) {
        await requestJson(owner.apiBaseUrl, command(groups), {
            method: 'POST',
            session: owner,
            expectedStatus: 201,
            body: {
                groupId,
                displayName: groupId,
                kind: 'room',
                joinMode: 'open',
                maxMembers: 2,
                retention: { mode: 'temporary' },
                createdByPrincipalId: owner.clientId,
                scheduledStartAtEpochMs,
                liveStandby: true,
                guestBooking: true,
                ...(groupId === 'standby-source' && { roomLobby: { returnWindowMs: 120_000, claimWindowMs: 60_000 } })
            }
        });
    }
    await requestJson(owner.apiBaseUrl, command(source + '/join'), {
        method: 'POST',
        session: player,
        body: { actorPrincipalId: player.clientId }
    });
    const guestPath = source + '/session/guest';
    const preview = async (origin: string, guestSecret: string) =>
        decodeGroupSessionPreview(
            await requestJson(origin, guestPath + '/preview', { method: 'POST', body: { guestSecret } })
        );
    const oldest = randomBytes(32).toString('hex');
    const next = randomBytes(32).toString('hex');
    for (const guestSecret of [oldest, next]) {
        await requestJson(owner.apiBaseUrl, command(guestPath), {
            method: 'POST',
            body: { guestSecret, action: 'confirm-standby', expectedScheduleRevision: 1 }
        });
        assert.equal((await preview(player.apiBaseUrl, guestSecret)).participation, 'standby-waiting');
    }

    const targetSession = target + '/session';
    const confirm = { expectedScheduleRevision: 1, startsAtEpochMs: null, action: 'confirm-standby' };
    await requestJson(owner.apiBaseUrl, command(targetSession), { method: 'POST', session: player, body: confirm });
    const view = decodeGroupSessionPreview(
        await requestJson(player.apiBaseUrl, targetSession, { method: 'GET', session: player })
    );
    assert.ok(view.offer);
    assert.equal(view.previousSeatRoom?.groupId, 'standby-source');
    const accept = {
        action: 'accept-standby',
        expectedScheduleRevision: 1,
        startsAtEpochMs: null,
        offerRevision: view.offer.revision,
        previousSeatRoom: view.previousSeatRoom
    };
    await requestJson(player.apiBaseUrl, command(targetSession), { method: 'POST', session: player, body: accept });

    const sourceSession = source + '/session';
    await requestJson(owner.apiBaseUrl, command(sourceSession), { method: 'POST', session: player, body: confirm });
    for (const origin of [owner.apiBaseUrl, player.apiBaseUrl]) {
        const returning = decodeGroupSessionPreview(
            await requestJson(origin, sourceSession, { method: 'GET', session: player })
        );
        assert.equal(returning.participation, 'standby-waiting');
        assert.equal(returning.canEnter, false);
        const promoted = await preview(origin, oldest);
        assert.equal(
            promoted.participation,
            'standby-offered',
            'The seat switch must promote the oldest source waiter'
        );
        assert.ok(promoted.offer);
        const waiting = await preview(origin, next);
        assert.equal(waiting.participation, 'standby-waiting');
        assert.equal(waiting.availableSeats, 0);
    }
}
