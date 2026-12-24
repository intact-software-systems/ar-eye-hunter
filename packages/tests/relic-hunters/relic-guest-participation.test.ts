import { describe, expect, it } from 'vitest';

import { createRelicGame, RELIC_PROTOCOL_VERSION, type RelicGameState } from '@relic-hunters/mod.ts';
import { captureRelicGameCommand, RelicGameMutationService } from '@relic-hunters/server/relic-game-mutation-service.ts';

import { createTestAuthSession } from '../shared-server/rallar-system/group-state/group-state-test-runtime.ts';
import { connectGameSession, createGameFixture, RELIC_FIXTURE_TRACE_ID } from './relic-game-database-fixture.ts';
import { createTournamentGameFixture } from './relic-tournament-database-fixture.ts';

type GameFixture = Pick<Awaited<ReturnType<typeof createGameFixture>>, 'service' | 'nowEpochMs' | 'storage'>;

describe('Relic guest participation', () => {
    it.each(['authenticated', 'group-policy'] as const)('refuses a guest reset before proposing an expedition (%s)', async (authorization) => {
        const fixture = await createGameFixture();
        try {
            const attempt = await readAsGuest(fixture, { ...fixture.command, authorization, operation: 'reset' }, null);
            expect(fixture.service.needsInitialState(attempt)).toBe(false);
            expect(fixture.service.compute(attempt)).toMatchObject({
                result: { status: 'refused', code: 'guest-reset-refused', httpStatus: 403 },
                save: null,
                outboxWrites: []
            });
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('refuses a guest in a tournament room', async () => {
        const fixture = await createTournamentGameFixture();
        try {
            const attempt = await readAsGuest(fixture, fixture.command, null);
            expect(fixture.service.needsInitialState(attempt)).toBe(false);
            expect(fixture.service.compute(attempt)).toMatchObject({
                result: { status: 'refused', code: 'guest-tournament-refused', httpStatus: 403 },
                save: null,
                tournamentWrite: null
            });
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('numbers a guest past every name in the party, keeps that name, and leaves account names alone', async () => {
        const fixture = await createGameFixture();
        try {
            const player = { ...createTestAuthSession('player'), username: 'Guest 1' };
            await connectGameSession(fixture, fixture.owner);
            await connectGameSession(fixture, player);
            const initial = createRelicGame(fixture.ref.groupId, fixture.ref.groupId, fixture.nowEpochMs);
            const join = {
                ...fixture.command,
                operation: 'command',
                move: {
                    protocolVersion: RELIC_PROTOCOL_VERSION,
                    kind: 'join-expedition',
                    gameId: fixture.ref.groupId,
                    username: 'Chosen by the page'
                }
            } as const;
            const account = {
                ...join,
                requestId: 'account-join',
                actor: { clientId: player.clientId, sessionId: player.sessionId, issuedAtEpochMs: player.issuedAtEpochMs }
            };
            await writeJoin(fixture, await readAttempt(fixture, account, initial));
            await writeJoin(fixture, await readAsGuest(fixture, { ...join, requestId: 'guest-join' }, null));
            expect(await readNames(fixture)).toEqual(['Guest 1', 'Guest 2']);

            const again = await readAsGuest(fixture, { ...join, requestId: 'guest-join-again' }, null);
            await writeJoin(fixture, again);
            expect(await readNames(fixture)).toEqual(['Guest 1', 'Guest 2']);
        }
        finally {
            await fixture.storage.close();
        }
    });
});

async function readNames(fixture: Awaited<ReturnType<typeof createGameFixture>>): Promise<readonly string[] | undefined> {
    const snapshot = await fixture.service.readCurrentSnapshot(fixture.command, 'default-qbox-server');
    return snapshot?.players.map((hunter) => hunter.username);
}

async function writeJoin(fixture: GameFixture, attempt: RelicGameMutationService.Attempt): Promise<void> {
    const computed = fixture.service.compute(attempt);
    expect(computed.result.status).toBe('applied');
    await fixture.storage.sql.begin((transaction) => fixture.service.write(transaction, computed));
}

async function readAttempt(
    fixture: GameFixture,
    command: RelicGameMutationService.CommandInput,
    initial: RelicGameState | null
): Promise<RelicGameMutationService.Attempt> {
    const ingress = fixture.service.capture(captureRelicGameCommand(command), initial, 'default-qbox-server');
    return { ...await fixture.service.read(ingress), attemptCount: 1, traceId: RELIC_FIXTURE_TRACE_ID };
}

/** The same attempt with its actor seated on a guest lease. */
async function readAsGuest(
    fixture: GameFixture,
    command: RelicGameMutationService.CommandInput,
    initial: RelicGameState | null
): Promise<RelicGameMutationService.Attempt> {
    const attempt = await readAttempt(fixture, command, initial);
    if (attempt.group === null) {
        throw new Error('Expected the expedition room');
    }
    const guestLease = { admittedAtEpochMs: fixture.nowEpochMs, expiresAtEpochMs: fixture.nowEpochMs + 60_000 };
    return {
        ...attempt,
        group: {
            ...attempt.group,
            snapshot: {
                ...attempt.group.snapshot,
                members: attempt.group.snapshot.members.map((member) => member.principalId === command.actor.clientId ? { ...member, guestLease } : member)
            }
        }
    };
}
