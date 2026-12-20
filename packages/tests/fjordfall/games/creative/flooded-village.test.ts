import {
    expect,
    it,
    vi
} from 'vitest';

import { createSoundscape } from '../../../../../apps/fjordfall/src/controls/session/rendering/create-soundscape.ts';
import { SoundBank } from '../../../../../apps/fjordfall/src/controls/sound-bank.ts';
import { starter, starterPatterns } from '../../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { createAdventure } from '../../../../../apps/fjordfall/src/games/create-adventure.ts';
import { questWarnings } from '../../../../../apps/fjordfall/src/games/editor/quest.ts';
import { fantasyDestination } from '../../../../../apps/fjordfall/src/games/fantasy/destination.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

it.each(['Boat', 'Fly'] as const)('can rescue the family by %s and start again with an empty ride', (power) => {
    const world = createWorld('village');
    const sketch = starter(power === 'Boat' ? starterPatterns.Boat : starterPatterns.Plane);
    const source = { ...createObject(world, 'original', { x: 3, z: 1 }), sketch };
    const result = createAdventure({ world, source, adventure: 'The Flooded Village', power });
    expect(result.left).toBeUndefined();
    const project = result.right!;
    expect(questWarnings(project.objects, project.game!.objectives).size).toBe(0);
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    let frame = play.advance(0, idleInput);
    const audio = new SoundBank();
    const echoes = vi.spyOn(audio, 'echo');
    const cues: { sound: string; result: string; }[] = [];
    vi.spyOn(audio, 'play').mockImplementation((sound) => {
        cues.push({ sound, result: frame.game!.result });
    });
    const sound = createSoundscape(audio, fantasyDestination(project.game))!;
    const phrases: { passengers: readonly string[]; notes: readonly number[]; }[] = [];
    echoes.mockImplementation((notes) => phrases.push({ passengers: frame.game!.inventory, notes }));
    for (let tick = 0; tick < 600 && !frame.game?.result; tick++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        sound(frame);
    }
    expect(phrases).toEqual([
        { passengers: [], notes: [330, 294, 247] },
        { passengers: ['Family'], notes: [392, 494, 587] }
    ]);
    expect(cues).toEqual([{ sound: 'Bell', result: 'solo won' }]);
    expect(frame.occupied).toBe('ride');
    expect(frame.game).toMatchObject({ result: 'solo won', inventory: [], progress: '2 / 2' });
    const replay = new SoloPlay(project);
    replay.startAtCreation('ride');
    expect(replay.advance(0, idleInput).game).toMatchObject({
        result: '',
        progress: 'Quest 0 / 2 · Collect Family raft',
        inventory: []
    });
});
