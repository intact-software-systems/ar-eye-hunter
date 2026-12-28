import * as THREE from 'three';
import { expect, it } from 'vitest';

import { sceneOptions } from '../../../../../apps/fjordfall/src/controls/session/rendering/start-rendering.ts';
import { explorerGestures } from '../../../../../apps/fjordfall/src/play/explorer-gesture.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { disposeTree } from '../../../../../apps/fjordfall/src/scene/dispose-tree.ts';
import { PlayerAvatars } from '../../../../../apps/fjordfall/src/scene/player-avatars.ts';
import { editTerrain } from '../../../../../apps/fjordfall/src/terrain/edit-terrain.ts';
import { createTerrain } from '../../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

it.each(explorerGestures)('keeps the swimmer at the surface throughout %s until walking ashore', (name) => {
    const terrain = editTerrain(createTerrain('Grasslands', 256, 1), { x: 0, y: 0, z: 4 }, { mode: 'Lake', radius: 4, material: 'Water' });
    const play = new SoloPlay({ ...createWorld('lake'), terrain });
    const avatars = new PlayerAvatars(disposeTree);
    function walk() {
        for (let tick = 0; tick < 90; tick++) {
            play.advance(1 / 60, { ...idleInput, move: 1 });
        }
    }
    function eyeHeight() {
        const frame = play.advance(1 / 60, idleInput);
        const { activity, gesture } = sceneOptions({ play, sandbox: play, filming: play });
        avatars.show(frame.players, { seconds: frame.tick / 60, reduced: false, activity, gesture });
        return avatars.getObjectByName('Eyes')!.getWorldPosition(new THREE.Vector3()).y;
    }
    walk();
    play.gesture(name);
    for (let tick = 1; tick <= 91; tick++) {
        const height = eyeHeight();
        expect(height).toBeGreaterThan(.05);
        expect(height).toBeLessThan(.25);
        if (tick === 45) {
            if (name === 'Crouch') {
                expect(height).toBeLessThan(.12);
            }
            else {
                const hands = avatars.getObjectsByProperty('name', 'Sleeve');
                const raised = hands.filter((hand) => new THREE.Box3().setFromObject(hand).max.y > .21);
                expect(raised).toHaveLength(name === 'Wave' ? 1 : 2);
            }
        }
    }
    walk();
    expect(eyeHeight()).toBeGreaterThan(1.55);
});
