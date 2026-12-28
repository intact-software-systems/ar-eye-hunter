import { expect, it } from 'vitest';

import { createAdventureMemory } from '../../../../apps/fjordfall/src/controls/session/rendering/create-adventure-memory.ts';
import { starter, starterPatterns } from '../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { createAdventure } from '../../../../apps/fjordfall/src/games/create-adventure.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { CompanionChoice } from '../../../../apps/fjordfall/src/world/companion-choice.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

function journey(adventure: 'Rescue' | 'The Lost Lighthouse') {
    const world = createWorld('island');
    const source = { ...createObject(world, 'plane', { x: 0, z: 7 }), sketch: starter(starterPatterns.Plane) };
    const power = adventure === 'Rescue' ? 'Drive' : 'Boat';
    const project = createAdventure({ world, source, adventure, power }).right!;
    const home = { ...world, id: 'home', objects: [source] };
    const choice = new CompanionChoice(async () => {
        throw new Error('Only session memory is available');
    });
    const bond = { world: home.id, object: source.id, travelling: true };
    void choice.choose(bond);
    function start(travelling: boolean) {
        const play = new SoloPlay(project);
        play.startAtCreation('ride');
        const invite = () => play.setCompanion({ home: source, here: false, travelling: true, movement: 'Fly' });
        if (travelling) {
            invite();
        }
        const visit = createAdventureMemory(project, play, choice)!;
        const item = project.game!.objectives[0].item;
        function tick(move = 0) {
            const frame = play.advance(1 / 60, { ...idleInput, move });
            return { recall: visit(frame, [home]), found: frame.game!.inventory.includes(item) };
        }
        function find() {
            for (let i = 0; i < 360; i++) {
                if (tick(1).found) {
                    return;
                }
            }
            throw new Error('The ride never reached the pickup');
        }
        return { tick, find, invite };
    }
    return { start, choice, bond };
}

it.each(['Rescue', 'The Lost Lighthouse'] as const)('recalls a shared pickup on a return to %s', (adventure) => {
    const { start, choice } = journey(adventure);
    const first = start(true);
    expect(first.tick().recall).toBeUndefined();
    first.find();
    const name = adventure === 'Rescue' ? 'Trout' : 'Sunstone';
    expect(choice.snapshot().bond?.discoveries).toEqual([name]);
    const memory = adventure === 'Rescue' ? 'We found the trout here!' : 'We found the Sunstone here!';
    expect(start(true).tick().recall).toBe(memory);
    expect(start(false).tick().recall).toBeUndefined();
});

it('does not credit a traveller who joins after the pickup or another drawing with the same id', async () => {
    const { start, choice, bond } = journey('Rescue');
    const alone = start(false);
    alone.find();
    alone.invite();
    alone.tick();
    expect(choice.snapshot().bond?.discoveries).toBeUndefined();
    await choice.choose({ ...bond, world: 'another' });
    start(true).find();
    expect(choice.snapshot().bond?.discoveries).toBeUndefined();
    expect(choice.snapshot().friends[0].discoveries).toBeUndefined();
});
