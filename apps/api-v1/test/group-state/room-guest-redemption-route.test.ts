import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';
import { Either } from '@shared/resilience/Either.ts';

import { createGroupStateRouteSnapshotWithMember, createGroupStateRouteTestRuntime } from './group-state-route-test-runtime.ts';

const path = '/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/guests/requests/redeem-room-guest-0001';
const invitationSecret = '1'.repeat(64);
const guestSecret = '2'.repeat(64);

test('rejects malformed guest redemption before admission and keeps secrets out of errors', async () => {
    const { app } = createGroupStateRouteTestRuntime({ installStateAuthentication: false });
    for (
        const body of [
            { invitationSecret, guestSecret: 'weak' },
            { invitationSecret, guestSecret, expectedParticipation: 'owner' },
            { invitationSecret, guestSecret, actorPrincipalId: 'alice' },
            { invitationSecret, guestSecret, requestId: 'conflicting-request' },
            { invitationSecret, guestSecret: invitationSecret }
        ]
    ) {
        const response = await app.request(path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        assert.equal(response.status, 400);
        assert.ok(!(await response.text()).includes(invitationSecret));
    }
});

test('a mismatched link cannot submit a guest admission for the other role', async () => {
    const snapshot = createGroupStateRouteSnapshotWithMember('room-1', 'owner', 'active');
    const watchSecret = await hashRoomInvitationSecret(invitationSecret);
    const verifier = await hashRoomInvitationSecret(watchSecret);
    const admissions: string[] = [];
    const { app } = createGroupStateRouteTestRuntime({
        installStateAuthentication: false,
        nowEpochMs: () => 10,
        isTemporaryGroupAvailable: async () => true,
        groupService: {
            readCurrentSnapshot: async () => ({
                ...snapshot,
                group: {
                    ...snapshot.group,
                    temporaryPlayerRoom: true,
                    metadata: { rallarSpectatorCapacity: 1 },
                    guestInvitation: { verifier, expiresAtEpochMs: 1000 }
                }
            })
        },
        writeGuestAdmission: async (admission) => {
            admissions.push(admission.participation ?? 'player');
            return Either.ofRight({ status: 'ok', result: { snapshot, event: null } });
        }
    });
    const redeem = (secret: string, expectedParticipation: string) =>
        app.request(path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ invitationSecret: secret, guestSecret, expectedParticipation })
        });
    const playerAsWatch = await redeem(invitationSecret, 'spectator');
    const watchAsPlayer = await redeem(watchSecret, 'player');
    assert.deepEqual(admissions, []);
    assert.equal(playerAsWatch.status, 400);
    assert.equal(watchAsPlayer.status, 400);

    await redeem(invitationSecret, 'player');
    await redeem(watchSecret, 'spectator');
    assert.deepEqual(admissions, ['player', 'spectator']);
});
