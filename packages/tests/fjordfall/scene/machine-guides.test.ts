import * as THREE from 'three';
import { expect, it } from 'vitest';

import { createShellFactory } from '../../../../apps/fjordfall/src/library/village/create-shell-factory.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { disposeTree } from '../../../../apps/fjordfall/src/scene/dispose-tree.ts';
import { MountedPulley } from '../../../../apps/fjordfall/src/scene/inventions/mounted-pulley.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('points along the linked shell belts in opposite directions and holds still with reduced motion', () => {
    const world = createShellFactory(createWorld('factory'));
    if (typeof world === 'string') {
        throw Error(world);
    }
    const session = new SoloPlay(world);
    const idle = session.advance(1 / 60, idleInput);
    session.factory!.use('Link factory');
    const linked = session.advance(1 / 60, idleInput);
    for (const id of ['shell-feeder', 'shell-track']) {
        const item = world.objects.find((object) => object.id === id)!;
        const material = new THREE.MeshLambertMaterial();
        const mesh = new CreationMesh(item, material);
        try {
            function render(frame: typeof idle, tick: number, reduced = false) {
                mesh.play({ pose: frame.poses.find((p) => p.id === id)!, tick, reduced });
                return mesh.root.getObjectByName('Belt direction')?.position.x;
            }
            expect(render(idle, 0)).toBeUndefined();
            const from = render(linked, 5);
            expect(from).toBeDefined();
            const delta = render(linked, 15)! - from!;
            expect(Math.sign(delta)).toBe(id === 'shell-feeder' ? 1 : -1);
            expect(render(linked, 30, true)).toBe(render(linked, 50, true));
            mesh.build();
            expect(mesh.root.getObjectByName('Belt direction')).toBeUndefined();
        }
        finally {
            mesh.dispose();
            material.dispose();
        }
    }
});

it('keeps the rope outlined and briefly lights its path when threaded', () => {
    const pulley = new MountedPulley(1);
    const pose = { id: 'test', raised: 0, slack: true, x: 2, z: 1, top: 2, mount: .5 };
    try {
        pulley.update(pose, false, 10);
        const line = pulley.root.children.find((child) => child.name === 'Rope') as THREE.Mesh<THREE.BoxGeometry, THREE.MeshLambertMaterial>;
        expect(line).toBeDefined();
        const rim = line.children[0] as THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>;
        expect(rim.geometry.parameters.width).toBeGreaterThan(line.geometry.parameters.width);
        expect(rim.material.side).toBe(THREE.BackSide);
        expect(rim.material.color.r).toBeLessThan(.1);
        const glow = line.material.emissive.getHex();
        pulley.update(pose, false, 140);
        expect(line.material.emissive.getHex()).not.toBe(glow);
        pulley.update(pose, true, 10);
        expect(line.material.emissive.getHex()).toBe(0);
    }
    finally {
        disposeTree(pulley.root);
    }
});
