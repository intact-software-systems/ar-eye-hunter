import { test } from 'bun:test';

import { opposingPartyPolicy, provePartyOffers } from '@shared-test/black-box-runner/cluster-proofs/room-events/prove-party-matchmaking.ts';

import { createPGliteTracedRallarServer } from '../db/pglite-traced-rallar-test-runtime.ts';

test('explicitly enabled test deployment lists signed-in party offers without sharing private rosters', async () => {
    const server = await createPGliteTracedRallarServer({
        stateApi: { strictReadAuthorization: true },
        parties: { testOffers: true },
        matchmaking: { policiesByApplication: { game: opposingPartyPolicy } }
    });
    try {
        await provePartyOffers(server.app);
    }
    finally {
        await server.stop();
    }
}, 30000);
