import { MeshLambertMaterial } from 'three';
import { expect, it } from 'vitest';

import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import type { PlayFrame } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { ShoreLife } from '../../../../../apps/fjordfall/src/scene/landscape/cove/shore-life.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

it('the rock yields while walking through it or driving behind it, without hiding the foam', () => {
    const shore = new ShoreLife();
    const rock = shore.getObjectByName('Split rock')!;
    const { x, z } = rock.position;
    const walk: PlayFrame = {
        camera: { x, y: 1.6, z, pitch: 0, yaw: Math.PI },
        tick: 0,
        players: [],
        poses: [],
        occupied: undefined,
        prompt: '',
        speed: 0,
        sounds: [],
        message: ''
    };
    shore.draw({ frame: walk, objects: new Map(), residents: false, reduced: true });
    expect(rock.visible).toBe(false);
    expect(shore.getObjectByName('Shell foam')?.visible).toBe(true);
    const car = { id: 'car', x, z: z + 2, y: 0, yaw: 0, rx: 0, rz: 0, animations: [], lit: false };
    const drive = { ...walk, camera: { ...walk.camera, y: 2.6, z: z - 3 }, poses: [car], occupied: car.id };
    shore.draw({ frame: { ...drive, occupied: undefined }, objects: new Map(), residents: true, reduced: false });
    expect(rock.visible).toBe(true);
    shore.draw({ frame: drive, objects: new Map(), residents: true, reduced: false });
    expect(rock.visible).toBe(false);
    shore.draw({ frame: { ...drive, camera: { ...drive.camera, x: 0 }, poses: [{ ...car, x: 0 }] }, objects: new Map(), residents: true, reduced: false });
    expect(rock.visible).toBe(true);
    shore.dispose();
});

it('the chase camera keeps a swimmer in view even though the player occupies no vehicle', () => {
    const shore = new ShoreLife();
    const rock = shore.getObjectByName('Split rock')!;
    const { x, z } = rock.position;
    const fish = new CreationMesh({
        ...createObject(createWorld('bay'), 'fish', { x, z: z + 2.5 }),
        sketch: createTrout(),
        swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] }
    }, new MeshLambertMaterial());
    const objects = new Map([['fish', fish]]);
    const pose = { id: 'fish', x, z: z + 2.5, y: -.8, yaw: 0, rx: 0, rz: 0, animations: [], lit: false };
    const frame: PlayFrame = {
        camera: { x, y: 2.007, z: z - 2.03, pitch: -.48, yaw: Math.PI },
        tick: 0,
        players: [],
        poses: [pose],
        occupied: undefined,
        prompt: '',
        speed: 0,
        sounds: [],
        message: ''
    };
    shore.draw({ frame, objects, residents: true, reduced: false });
    expect(rock.visible).toBe(false);
    shore.draw({ frame: { ...frame, poses: [{ ...pose, z: 70 }] }, objects, residents: true, reduced: false });
    expect(rock.visible).toBe(true);
    fish.dispose();
    shore.dispose();
});

it('shows the fallen branch at the simulation height, keeping a clear path once lifted', () => {
    const shore = new ShoreLife();
    const frame = {
        camera: { x: 0, y: 1.6, z: 10, pitch: 0, yaw: Math.PI },
        tick: 0,
        players: [],
        poses: [],
        occupied: undefined,
        prompt: '',
        speed: 0,
        sounds: [],
        message: ''
    };
    shore.draw({ frame: { ...frame, branchLift: 0 }, objects: new Map(), residents: false, reduced: false });
    const branch = shore.getObjectByName('Fallen branch')!;
    expect(branch.visible).toBe(true);
    expect(branch.position.z).toBe(13.5);
    expect(branch.rotation.z).toBe(0);
    shore.draw({ frame: { ...frame, branchLift: 1 }, objects: new Map(), residents: false, reduced: false });
    expect(branch.rotation.z).toBeGreaterThan(1.4);
    shore.draw({ frame, objects: new Map(), residents: false, reduced: false });
    expect(branch.visible).toBe(false);
    shore.dispose();
});
