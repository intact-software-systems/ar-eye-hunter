import { expect, it } from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { toParticipantCode } from '../../src/game-night/participant-code.ts';
import { nightTitle } from '../../src/game-night/round.ts';
import { startTable, type RoundTable } from './round-table.ts';

async function readStandings(table: RoundTable) {
    const visitor = await table.lobby('visitor', { kind: 'standings' });
    const standings = await visitor.read();
    expect(standings).toHaveProperty('people');
    expect(await visitor.read()).toEqual({ closed: 1000 });
    return standings;
}

async function startRound(table: RoundTable) {
    const red = await table.connect('player-a', false);
    await red.read();
    const gold = await table.connect('player-b', false);
    const { match } = await red.read();
    await gold.read();
    if (!isApiJsonObject(match)) {
        throw new Error('Missing match');
    }
    return { red, gold, id: match.id };
}

async function dropColumns({ red, gold, id }: Awaited<ReturnType<typeof startRound>>, columns: string) {
    for (const [revision, column] of Array.from(columns).entries()) {
        const player = revision % 2 === 0 ? red : gold;
        player.send({ kind: 'turn', id, revision, action: Number(column) });
        await Promise.all([red.read(), gold.read()]);
    }
}

it('counts a finished game once through retries, reconnect, host change and rotation', async () => {
    const table = await startTable('four-in-a-row');
    const round = await startRound(table);
    await dropColumns(round, '010101');
    expect(await readStandings(table)).toEqual({ people: [], computer: [] });
    const last = { kind: 'turn', id: round.id, revision: 6, action: 0 };
    round.red.send(last);
    const final = await round.red.read();
    expect(final).toMatchObject({ match: { result: { winner: 0 } } });
    const restored = await table.connect('player-a', false);
    expect(await restored.read()).toEqual(final);
    restored.send(last);
    expect(await restored.read()).toEqual(final);

    table.event.title = nightTitle('four-in-a-row', 'New host');
    table.event.occurrence++;
    await dropColumns(await startRound(table), '342213236153665165335610651521020040404424');
    expect(await readStandings(table)).toEqual({
        people: [
            { player: toParticipantCode('player-a'), wins: 1, draws: 1, losses: 0 },
            { player: toParticipantCode('player-b'), wins: 0, draws: 1, losses: 1 }
        ],
        computer: []
    });
});

it('omits interrupted games and verifies active lobby membership for every read', async () => {
    const table = await startTable();
    const { red, id } = await startRound(table);
    red.send({ kind: 'interrupt', id, revision: 0 });
    expect(await red.read()).toMatchObject({ interrupted: true });
    expect(await readStandings(table)).toEqual({ people: [], computer: [] });
    table.event.inactive = 'visitor';
    const denied = await table.lobby('visitor', { kind: 'standings' });
    expect(await denied.read()).toEqual({ closed: 4001 });
});
