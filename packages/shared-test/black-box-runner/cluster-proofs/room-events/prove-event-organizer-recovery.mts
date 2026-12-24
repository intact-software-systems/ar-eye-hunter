import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { requestJson, requireRecord, type ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';

interface EventPost {
    readonly session: ProofSession;
    readonly path: string;
    readonly body: object;
    readonly expectedStatus?: number | number[];
}

/** A deliberate handover stays valid during recovery. The event CAS and presence fences decide the three-way race. */
export async function proveEventOrganizerRecovery(owner: ProofSession, staff: ProofSession): Promise<void> {
    const groups = '/api/state/apps/event-qualification/workspaces/' + crypto.randomUUID() + '/groups';
    const lobby = groups + '/recovery';
    const event = lobby + '/event';
    const command = (path: string) => toApiMutationRequestPath(path, crypto.randomUUID());
    const post = ({ session, path, body, expectedStatus = 200 }: EventPost) =>
        requestJson(session.apiBaseUrl, command(path), { method: 'POST', session, body, expectedStatus });
    const enter = (session: ProofSession, room: string, generationId: string) =>
        requestJson(session.apiBaseUrl, command(room + '/sessions/' + session.sessionId), {
            method: 'PUT',
            session,
            body: {
                principalId: session.clientId,
                generationId,
                connectionGenerationId: generationId,
                publicationKey: null
            }
        });
    const getEvent = (session: ProofSession) => requestJson(session.apiBaseUrl, event, { method: 'GET', session });

    await post({
        session: owner,
        path: groups,
        body: {
            groupId: 'recovery',
            kind: 'room',
            joinMode: 'invite-only',
            displayName: 'Recovery',
            createdByPrincipalId: owner.clientId,
            maxMembers: 8
        },
        expectedStatus: 201
    });
    await post({ session: owner, path: lobby + '/invites/' + staff.clientId, body: {} });
    await post({ session: staff, path: lobby + '/invites/accept', body: {} });
    await post({
        session: owner,
        path: event,
        body: {
            action: 'create',
            closesAt: Date.now() + 180_000,
            courts: [{ groupId: 'one', capacity: 1 }, { groupId: 'two', capacity: 1 }],
            organizerRecovery: {
                replacementId: staff.clientId,
                graceMs: 150,
                tierWindowMs: 500
            }
        }
    });
    for (const player of [owner, staff]) {
        await post({
            session: player,
            path: event,
            body: { action: 'propose', partyId: player.clientId, players: [player.clientId] }
        });
        const { groupId, occurrence, offerRevision, partyId } = requireRecord(
            (await getEvent(player)).offer,
            'court offer'
        );
        await post({
            session: player,
            path: event,
            body: { action: 'claim', groupId, occurrence, offerRevision, partyId }
        });
    }
    const court = groups + '/one';
    const generation = crypto.randomUUID();
    await enter(owner, court, generation);
    await enter(staff, groups + '/two', crypto.randomUUID());
    await post({ session: owner, path: court + '/director/appoint', body: {} });
    const started = await requestJson(owner.apiBaseUrl, command(court), {
        method: 'PUT',
        session: owner,
        body: {
            roomClock: {
                name: 'match',
                operation: 'advance-phase',
                phase: 'play',
                durationMs: 120_000,
                expectedRevision: 0,
                expectedDirectorEpoch: 1
            }
        }
    });
    const clocks = (value: typeof started) =>
        requireRecord(requireRecord(value.group, 'group').metadata, 'metadata').rallarRoomClocks;
    assert.ok(Array.isArray(clocks(started)));
    const before = await requestJson(owner.apiBaseUrl, event + '/organizer', { method: 'GET', session: owner });
    await post({ session: owner, path: event, body: { action: 'offer-handover', recipientId: staff.clientId } });
    const { offerId } = requireRecord((await getEvent(staff)).handover, 'deliberate handover');
    await post({
        session: owner,
        path: court + '/sessions/' + owner.sessionId + '/disconnect',
        body: { generationId: generation, principalId: owner.clientId }
    });
    await delay(180);
    const lossId = (await getEvent(staff)).recoveryClaim;
    assert.equal(typeof lossId, 'string');
    const [recovered, accepted] = await Promise.all([
        post({
            session: { ...staff, apiBaseUrl: owner.apiBaseUrl },
            path: event,
            body: { action: 'claim-organizer', lossId },
            expectedStatus: [200, 400, 403]
        }),
        post({
            session: staff,
            path: event,
            body: { action: 'accept-handover', offerId },
            expectedStatus: [200, 400, 403]
        }),
        enter(owner, court, crypto.randomUUID())
    ]);
    assert.equal(Number(typeof recovered.revision === 'number') + Number(typeof accepted.revision === 'number'), 1);
    for (const apiBaseUrl of [owner.apiBaseUrl, staff.apiBaseUrl]) {
        const view = await requestJson(apiBaseUrl, event + '/organizer', { method: 'GET', session: staff });
        assert.equal(view.organizerId, staff.clientId);
        assert.deepEqual(view.courts, before.courts);
        for (const path of [lobby, court, groups + '/two']) {
            const snapshot = await requestJson(apiBaseUrl, path, { method: 'GET', session: staff });
            assert.equal(requireRecord(snapshot.group, 'event room').ownerPrincipalId, staff.clientId);
            assert.ok(Array.isArray(snapshot.members));
            const active = snapshot.members.map((row) => requireRecord(row, 'event room member')).filter((row) =>
                row.status === 'active'
            );
            assert.equal(active.find((row) => row.principalId === staff.clientId)?.role, 'owner');
            assert.equal(
                active.find((row) => row.principalId === owner.clientId)?.role,
                path === groups + '/two' ? undefined : 'member'
            );
            if (path === court) {
                assert.deepEqual(clocks(snapshot), clocks(started));
            }
        }
        await requestJson(apiBaseUrl, event + '/organizer', { method: 'GET', session: owner, expectedStatus: 403 });
    }
}
