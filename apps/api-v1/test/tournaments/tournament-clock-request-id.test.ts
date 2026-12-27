import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { computeSha256CanonicalJson } from '@shared-server/rallar-system/protocol/compute-sha256-canonical-json.ts';
import { TOURNAMENT_RECONCILE_TOPIC } from '@shared-server/rallar-system/tournaments/tournament-signal.ts';

import { prepareIntegrationRallarServer } from '../db/pglite-traced-rallar-test-runtime.ts';
import { waitFor } from '../wait-for.ts';
import {
    applyTournamentTestRequest,
    createTournamentTestCup,
    readTournamentTestClock,
    readTournamentTestMatch,
    scheduleTournamentTestMatch,
    sendTournamentTestRequest,
    type TournamentTestCup
} from './tournament-test-cup.ts';

const SCOPE = { applicationId: 'game', workspaceId: 'default' };
/** Long enough to check in and send one more request after the match is scheduled. */
const NO_SHOW_GRACE_MS = 6_000;
const TEST_TIMEOUT_MS = 60_000;

test('settles each unattended match at its deadline beside a player\'s request of the same id', async () => {
    const server = await prepareIntegrationRallarServer({
        tournaments: {
            profiles: [{ scope: SCOPE, rulesId: 'native-v1', noShowGraceMs: NO_SHOW_GRACE_MS, gameLifecycleTopic: 'app:game:tournament-start' }]
        }
    });
    server.rallar.mountRest(server.app);
    server.rallar.start();
    try {
        const cup = await createTournamentTestCup(server, SCOPE);
        const [alice, bob, charlie] = cup.players;

        const first = await scheduleTournamentTestMatch(cup, 'semifinal-1');
        const checkIn = { type: 'check-in', slot: 'semifinal-1', attemptId: first.binding.attemptId } as const;
        const accepted = { player: alice, requestId: await readNoShowClockId(cup, checkIn.attemptId), request: checkIn };
        const acceptance = await sendTournamentTestRequest(cup, accepted);
        assert.equal(acceptance.status, 'applied');
        await waitForNoShow(cup, 'semifinal-1', alice.clientId);

        const second = await scheduleTournamentTestMatch(cup, 'semifinal-2');
        const { attemptId } = second.binding;
        await applyTournamentTestRequest(cup, charlie, { type: 'check-in', slot: 'semifinal-2', attemptId });
        const refused = {
            player: alice,
            requestId: await readNoShowClockId(cup, attemptId),
            request: { type: 'check-in', slot: 'semifinal-2', attemptId }
        } as const;
        const refusal = await sendTournamentTestRequest(cup, refused);
        assert.equal(refusal.code, 'not-a-competitor');
        await waitForNoShow(cup, 'semifinal-2', charlie.clientId);

        // A new request for either match is refused now, so an equal answer is the first one.
        assert.deepEqual(await sendTournamentTestRequest(cup, accepted), acceptance);
        assert.deepEqual(await sendTournamentTestRequest(cup, refused), refusal);
        for (const { requestId, request } of [accepted, refused]) {
            assert.equal((await sendTournamentTestRequest(cup, { player: bob, requestId, request })).code, 'match-resolved');
        }
    }
    finally {
        await server.stop();
    }
}, TEST_TIMEOUT_MS);

/** The request id of the reconciliation that the match's persisted no-show signal admits when it is delivered. */
async function readNoShowClockId({ server }: TournamentTestCup, attemptId: string): Promise<string> {
    const { resource } = await readTournamentTestClock(server.sql, TOURNAMENT_RECONCILE_TOPIC, attemptId);
    return computeSha256CanonicalJson(JSON.parse(resource));
}

/** Any later bracket request would settle the match too, so the caller sends none until this returns. */
async function waitForNoShow(cup: TournamentTestCup, slot: 'semifinal-1' | 'semifinal-2', winnerPrincipalId: string): Promise<void> {
    const resolution = await waitFor(`${slot} to be settled`, async () => (await readTournamentTestMatch(cup, slot)).resolution ?? undefined);
    assert.equal(resolution.reason, 'no-show');
    assert.equal(resolution.winnerPrincipalId, winnerPrincipalId);
}
