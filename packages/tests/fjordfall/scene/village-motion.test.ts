import * as THREE from 'three';
import { expect, it } from 'vitest';

import { millTrail } from '../../../../apps/fjordfall/src/home/trails/mill-trail.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { PipKettle } from '../../../../apps/fjordfall/src/scene/residents/pip-kettle.ts';

it('Pip tips the lid and waves the spout without hopping away from the basket', () => {
    const pip = new PipKettle();
    pip.wave(12, false);
    expect(pip.root.rotation.z).toBeGreaterThan(.12);
    expect(pip.root.position.y).toBe(0);
    pip.wave(33, false);
    expect(pip.root.rotation.z).toBeLessThan(0);
    pip.wave(12, true);
    const still = pip.root.rotation.z;
    expect(still).toBeGreaterThan(0);
    pip.wave(50, true);
    expect(pip.root.rotation.z).toBe(still);
    pip.dispose();
});

it('paddles catch warm light in step with the wheel only while working', () => {
    const mill = millTrail('mill', undefined, true);
    const wheel = mill.objects.find((o) => o.id === 'wheel')!;
    const frame = new SoloPlay(mill).advance(0, idleInput);
    const pose = frame.poses.find((o) => o.id === 'wheel')!;
    const material = new THREE.MeshLambertMaterial();
    const drawing = new CreationMesh(wheel, material);
    const paddles = drawing.pieces.find((p) => p.part?.id === 'paddles')!;
    function light(tick: number, reduced: boolean, running = true) {
        const animations = running ? [{ id: 'paddles', start: 0 }] : [];
        drawing.play({ pose: { ...pose, animations }, tick, reduced });
        return paddles.surface.mesh.material.emissive.getHex();
    }
    expect(light(0, false, false)).toBe(0);
    expect(light(0, false)).not.toBe(light(60, false));
    expect(light(30, true)).toBe(light(120, true));
    expect(light(30, true)).not.toBe(0);
    drawing.dispose();
    material.dispose();
});
