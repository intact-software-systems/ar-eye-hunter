import {
    assert,
    expect,
    it,
    vi
} from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { goGames } from '../../../fixtures/event-games.ts';
import { toRecordedAction } from '../../../server/tournament/to-recorded-action.ts';
import { chooseTurn } from '../../../src/go/choose-turn.ts';
import { definitionFor } from '../../../src/go/go.ts';
import { createMatch, playTurn } from '../../../src/table-match.ts';
import { openTable } from '../round-table.ts';

it.each(goGames)('%s keeps a complete Computer game playable after reconnect and scores it once', async (game) => {
    const random = createSeededRandom(71);
    using choice = vi.spyOn(Math, 'random').mockImplementation(random);
    const table = await openTable(game);
    table.event.mixed = true;
    table.event.players = ['player-a'];
    table.event.availableSeats = 1;
    expect(await (await table.lobby('organizer')).read()).toMatchObject({ game });
    table.event.availableSeats = 0;
    let human = await table.connect('player-a', false);
    const opening = await human.read();
    assert(isApiJsonObject(opening.match) && typeof opening.match.id === 'string');

    const definition = definitionFor(game);
    const rules = definition.rules(2);
    const { id } = opening.match;
    let replay = createMatch(rules, id);
    let resumedReview = false;
    while (!replay.result && replay.revision < 800) {
        const { revision, position } = replay;
        const action = chooseTurn(position, 'Easy', random());
        assert(action !== undefined);
        human.send({ kind: 'turn', id, revision, action });
        const updated = await human.read();
        const { match } = updated;
        assert(isApiJsonObject(match) && Array.isArray(match.history));
        expect(match.history[revision]).toBe(rules.describe(action, position));
        replay = playTurn(rules, replay, { id, revision, action, seat: 0 });
        for (const reply of match.history.slice(revision + 1)) {
            assert(typeof reply === 'string');
            const move = toRecordedAction({ game, match: replay }, reply);
            assert(definition.isAction(move));
            replay = playTurn(rules, replay, { id, revision: replay.revision, action: move, seat: 1 });
        }
        expect(match).toEqual(replay);
        if (replay.position.passes === 2 && !replay.result) {
            human = await table.connect('player-a', false);
            expect(await human.read()).toEqual(updated);
            resumedReview = true;
        }
    }
    expect(resumedReview).toBe(true);
    assert(replay.result);
    const { winner } = replay.result;
    expect(replay.result.reason).toContain(' by ');
    const scores = await table.lobby('visitor', { kind: 'standings' });
    expect(await scores.read()).toMatchObject({
        people: [],
        computer: [{ wins: Number(winner === 0), losses: Number(winner === 1), draws: 0 }]
    });
}, 30000);
