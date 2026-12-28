import {
    opposingPartyPolicy,
    proveAccountMatchmaking,
    proveOpposingParties
} from '@shared-test/black-box-runner/cluster-proofs/room-events/prove-party-matchmaking.ts';
import { test } from 'bun:test';
import { createPGliteTracedRallarServer, issueTracedTestSession } from '../db/pglite-traced-rallar-test-runtime.ts';

test('default API matches two authenticated accounts, replays requests and exposes one committed room', async () => {
    const server = await createPGliteTracedRallarServer();
    try {
        const alice = await issueTracedTestSession(server.rallar.runtime, 'alice');
        const admin = await issueTracedTestSession(server.rallar.runtime, 'admin');
        await proveAccountMatchmaking(server.app, alice, admin);
    }
    finally {
        await server.stop();
    }
});

test('two whole parties confirm privately and recover their original sides through the room API', async () => {
    const server = await createPGliteTracedRallarServer({
        stateApi: { strictReadAuthorization: true },
        matchmaking: { policiesByApplication: { game: opposingPartyPolicy } }
    });
    try {
        await proveOpposingParties(server.app);
    }
    finally {
        await server.stop();
    }
}, 15000);
