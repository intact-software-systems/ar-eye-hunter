import { expect, it } from 'vitest';

import { ingredientChoices } from '../../../../apps/fjordfall/src/games/game-definition.ts';
import { GameSession } from '../../../../apps/fjordfall/src/games/session/game-session.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { Participant } from '../../../../apps/fjordfall/src/play/participant.ts';
import { walkingFootprint } from '../../../../apps/fjordfall/src/play/physics/collision.ts';
import { computePlaySpace } from '../../../../apps/fjordfall/src/play/physics/play-space.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { readWorldFile, validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const source = instantiate(createWorld('forge'), 'Treasure');
const [amber, topaz, stone] = source.game!.objectives;
const recipe = { ...stone, kind: 'Craft' as const, item: 'Sun charm', ingredients: ['Amber', 'Topaz'] as const };
const game = { ...source.game!, objectives: [amber, topaz, recipe] };
const world = { ...source, game };

it('crafts at a station after file transfer and awards the recipe points once', async () => {
    expect(validateWorld(world)).toEqual([]);
    const file = new File([JSON.stringify(world)], 'forge.json');
    const imported = await readWorldFile(file);
    const play = new SoloPlay(imported.right!);
    for (let i = 0; i < 240; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(play.advance(0, idleInput).game).toMatchObject({
        inventory: ['Sun charm'],
        result: 'solo won',
        scores: [{ name: 'solo', points: 30 }]
    });
});

it('never pools ingredients between players or loses an item on an unsuccessful attempt', () => {
    const session = new GameSession(game);
    const station = new PlayObject(source.objects[2]);
    const players = ['a', 'b'].map((id) => new Participant(id, { point: walkingFootprint(station.box), floor: 0 }));
    const space = computePlaySpace([station], players);
    const objects = new Map([[recipe.object, station]]);
    players[0].inventory.add('Amber');
    players[1].inventory.add('Topaz');
    session.syncPlayers(players);
    session.advance({ players, objects, space, tick: 1 });
    expect(session.status(players[0], 1)).toMatchObject({ inventory: ['Amber'], progress: '0 / 3' });
    expect(session.status(players[1], 1).inventory).toEqual(['Topaz']);
    players[0].inventory.add('Topaz');
    players[0].inventory.add('Sun charm');
    session.advance({ players, objects, space, tick: 2 });
    expect(players[0].inventory.size).toBe(3);
    players[0].inventory.delete('Sun charm');
    session.advance({ players, objects, space, tick: 3 });
    session.advance({ players, objects, space, tick: 4 });
    expect(session.status(players[0], 4)).toMatchObject({ inventory: ['Sun charm'], progress: '1 / 3' });
    expect(session.status(players[1], 4).inventory).toEqual(['Topaz']);
});

it('requires two different ingredients, a distinct output and the right shape for each objective', async () => {
    for (const ingredients of [[], ['Amber'], ['Amber', 'Amber'], ['Amber', 'Sun charm'], ['Amber', ' '], ['Amber', 'Topaz', 'Quartz']]) {
        const invalid = { ...world, game: { ...game, objectives: [{ ...recipe, ingredients }] } };
        expect((await readWorldFile(new File([JSON.stringify(invalid)], 'bad.json'))).left).toBeTruthy();
    }
    expect(validateWorld({ ...world, game: { ...game, objectives: [{ ...recipe, kind: 'Collect' as const }] } }).length).toBeGreaterThan(0);
});

it('offers gifts and reachable recipe outputs without suggesting a circular dependency', () => {
    const present = {
        ...source.objects[0],
        rules: [{
            id: 'gift',
            trigger: 'Interact',
            actions: [{ kind: 'Give item', target: 'self', name: 'Ribbon' }]
        }] as const
    };
    const objects = [present, ...source.objects.slice(1)];
    expect(ingredientChoices(objects, game.objectives, stone.object)).toEqual(['Ribbon', 'Amber', 'Topaz']);
    expect(ingredientChoices(objects, game.objectives, 'bench')).toContain('Sun charm');
    const loop = { ...amber, kind: 'Craft' as const, ingredients: ['Sun charm', 'Ribbon'] as const };
    expect(ingredientChoices(objects, [recipe, loop, topaz], 'bench')).toEqual(['Ribbon', 'Topaz']);
});

it('uses the station name for an empty output and rejects invisible crafted items', () => {
    const configured = (item: string) => ({ ...world, game: { ...game, objectives: [amber, topaz, { ...recipe, item }] } });
    expect(validateWorld(configured(''))).toEqual([]);
    expect(ingredientChoices(world.objects, configured('').game.objectives, 'bench')).toContain('Sunstone');
    expect(validateWorld(configured('   '))).not.toEqual([]);
});
