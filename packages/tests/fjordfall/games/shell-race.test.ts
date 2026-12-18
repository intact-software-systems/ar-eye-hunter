import { expect, it } from 'vitest';
import { makeShellRace } from '../../../../apps/fjordfall/src/games/playground.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { readWorldFile, validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const island = instantiate(createWorld('island'), 'Sandbox');

function race(play: SoloPlay) {
    const steps = new Set<string>();
    for (let i = 0; i < 420; i++) {
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        steps.add(frame.game!.progress);
        if (frame.game?.result) {
            return { steps: [...steps], result: frame.game.result };
        }
    }
    return { steps: [...steps], result: '' };
}

it('follows the actual shell trail twice through a file roundtrip, without replacing drawings', async () => {
    const course = makeShellRace(island)!;
    expect(course.objects).toBe(island.objects);
    expect(course.terrain).toBe(island.terrain);
    expect(course.game?.instructions).toContain('five');
    expect(validateWorld(course)).toEqual([]);
    const saved = JSON.stringify(course);
    const file = await readWorldFile(new File([saved], 'race.json'));
    for (let i = 0; i < 2; i++) {
        expect(race(new SoloPlay(file.right!))).toEqual({
            steps: [
                'Quest 0 / 5 · Reach Shell Harbour',
                'Quest 1 / 5 · Reach Coral shell',
                'Quest 2 / 5 · Reach Dawn shell',
                'Quest 3 / 5 · Reach Echo shell',
                'Quest 4 / 5 · Reach Singing Cove',
                '5 / 5'
            ],
            result: 'solo won'
        });
    }
    expect(JSON.stringify(file.right)).toBe(saved);
});

it('only offers a race on a complete trail and leaves an existing game alone', () => {
    expect(makeShellRace({ ...island, objects: island.objects.filter((item) => item.id !== 'shell-2') })).toBeUndefined();
    expect(makeShellRace(makeShellRace(island)!)).toBeUndefined();
});

it('uses renamed checkpoints and respects an edited timer', () => {
    const renamed = { ...island, objects: island.objects.map((item) => item.id === 'shell-0' ? { ...item, name: 'My boot' } : item) };
    const course = makeShellRace(renamed)!;
    const play = new SoloPlay({ ...course, game: { ...course.game!, seconds: 1 } });
    expect(play.advance(0, idleInput).game?.progress).toContain('My boot');
    for (let i = 0; i < 60; i++) {
        play.advance(1 / 60, idleInput);
    }
    expect(play.advance(1 / 60, idleInput).game?.result).toBe('Time is up');
});

it('gives directions that stay true when a player moves a shell off the straight path', () => {
    const moved = { ...island, objects: island.objects.map((item) => item.id === 'shell-2' ? { ...item, x: 5 } : item) };
    const course = makeShellRace(moved)!;
    expect(validateWorld(course)).toEqual([]);
    expect(race(new SoloPlay(course)).steps.at(-1)).toContain('Reach Dawn shell');
    expect(course.game?.instructions).toContain('in order');
});
