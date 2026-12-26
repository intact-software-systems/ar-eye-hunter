import { expect, it } from 'vitest';

import { sceneOptions } from '../../../../apps/fjordfall/src/controls/session/rendering/start-rendering.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('only offers the shore in free play, even when a creative challenge still has a sandbox walker', () => {
    const play = new SoloPlay({ ...createWorld('shore'), terrain: starterTerrain('Archipelago') });
    play.advance(1 / 60, { ...idleInput, camera: true });
    const free = sceneOptions({ play, sandbox: play, filming: play });
    const challenge = sceneOptions({ play, sandbox: play, filming: undefined });
    const preview = sceneOptions({ play, sandbox: undefined, filming: undefined });
    const room = sceneOptions({ play: undefined, sandbox: undefined, filming: undefined });
    expect(free.sandbox).toBe(true);
    expect(challenge.walker).toBeDefined();
    expect(challenge.sandbox).toBe(false);
    expect(preview.sandbox).toBe(false);
    expect(room.sandbox).toBe(false);
});
