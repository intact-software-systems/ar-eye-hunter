import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { Scene } from '@babylonjs/core/scene.js';
import {
    beforeAll,
    beforeEach,
    expect,
    it
} from 'vitest';

import type { PreparedAssetLevel } from '../../../scripts/prepare-game-assets/optimize-asset.ts';
import { AdaptiveModels } from '../../game-assets/adaptive-models.ts';
import { ModelAreas } from '../../game-assets/model-areas.ts';

import { prepareModelLevels, toModelLevels } from './prepare-model-levels.ts';

let levels: PreparedAssetLevel[];
let scene: Scene;
let camera: FreeCamera;
let roots: TransformNode[];

beforeAll(async () => {
    levels = await prepareModelLevels('rallar-explorer');
});

beforeEach(() => {
    const engine = new NullEngine();
    scene = new Scene(engine);
    camera = new FreeCamera('route', new Vector3(0, 1, 0), scene);
    camera.minZ = 0.1;
    camera.maxZ = 20;
    roots = [];
    return () => engine.dispose();
});

const margins = { approachMetres: 3, exitMetres: 6 };

function area(id: string, z: number, model = 'walker'): ModelAreas.Definition {
    return {
        id,
        origin: new Vector3(0, 0, z),
        halfExtent: new Vector3(3, 3, 3),
        layout: {
            placements: [{ id, anchor: 'base', translation: [0, 0, 0], yaw: 0, scale: 1, model }]
        },
        spanMetres: 6,
        onEnter: (root) => roots.push(root)
    };
}

function createModels(fetch: typeof globalThis.fetch): AdaptiveModels {
    return new AdaptiveModels(scene, {
        files: { walker: toModelLevels(levels, 1.88), missing: toModelLevels(levels, 1.88, 'missing/') },
        quality: 'low',
        baseUrl: '/',
        fetch,
        requestRedraw: () => {}
    });
}

function explorer(): Response {
    return new Response(Uint8Array.from(levels[3].bytes));
}

it('warms only on approach, promotes a pending download on entry and releases actors beyond the exit margin', async () => {
    const downloads: string[] = [];
    const wait = Promise.withResolvers<Response>();
    const models = createModels((url) => {
        downloads.push(String(url));
        return wait.promise;
    });
    const areas = new ModelAreas(scene, [area('vault', 28)], margins);
    models.update(camera, 0, areas);
    expect(models.diagnostics().sources.pending).toBe(0);

    camera.position.z = 3;
    models.update(camera, 0, areas);
    await expect.poll(() => downloads).toEqual(['/3']);
    expect(areas.activeIds).toEqual([]);
    expect(models.diagnostics().placements).toHaveLength(0);

    camera.position.z = 12;
    models.update(camera, 0, areas);
    expect(areas.activeIds).toEqual(['vault']);
    const prop = new TransformNode('host actor', scene);
    prop.parent = roots[0];
    expect(roots[0].position.z).toBe(28);
    wait.resolve(explorer());
    await expect.poll(() => models.diagnostics().placements[0].visible).toBe(true);
    expect(downloads).toEqual(['/3']);

    camera.position.z = 1;
    models.update(camera, 0, areas);
    expect(prop.isDisposed()).toBe(false);
    camera.position.z = 12;
    models.update(camera, 0, areas);
    expect(roots).toHaveLength(1);
    camera.position.z = -3;
    models.update(camera, 0, areas);
    expect(prop.isDisposed()).toBe(true);
    expect(models.diagnostics().placements).toHaveLength(0);

    camera.position.z = 12;
    models.update(camera, 0, areas);
    await expect.poll(() => scene.skeletons.length).toBe(1);
    expect(roots).toHaveLength(2);
    expect(downloads).toHaveLength(1);
    scene.dispose();
    expect(areas.activeIds).toEqual([]);
});

it('preserves a neighbouring skeleton and unrelated scene state through an optional failure and departure', async () => {
    const independent = new TransformNode('independent', scene);
    const models = createModels(async (url) => String(url).includes('missing') ? new Response(null, { status: 503 }) : explorer());
    const areas = new ModelAreas(scene, [area('near', 3), area('far', 18), area('optional', 4, 'missing')], margins);
    models.update(camera, 0, areas);
    await expect.poll(() => scene.skeletons.length).toBe(2);
    expect(models.diagnostics().failures[0]).toContain('503');
    const survivor = roots.find((root) => root.position.z === 18)?.getChildMeshes().find((mesh) => mesh.skeleton)?.skeleton;
    expect(survivor).toBeDefined();

    camera.position.z = 14;
    models.update(camera, 0, areas);
    expect(areas.activeIds).toEqual(['far']);
    expect(scene.skeletons).toEqual([survivor]);
    expect(models.diagnostics().failures).toEqual([]);
    areas.dispose();
    models.update(camera, 0, areas);
    expect(scene.skeletons).toHaveLength(0);
    expect(independent.isDisposed()).toBe(false);
});

it('abandons an approaching load on reversal and ignores a late response after teardown', async () => {
    const requests: AbortSignal[] = [];
    const wait = Promise.withResolvers<Response>();
    const models = createModels((url, init) => {
        requests.push(init!.signal!);
        return wait.promise;
    });
    const areas = new ModelAreas(scene, [area('far', 25)], margins);
    models.update(camera, 0, areas);
    await expect.poll(() => requests.length).toBe(1);
    camera.position.z = -6;
    models.update(camera, 0, areas);
    expect(requests[0].aborted).toBe(true);

    camera.position.z = 10;
    models.update(camera, 0, areas);
    await expect.poll(() => requests.length).toBe(2);
    areas.dispose();
    expect(requests[1].aborted).toBe(true);
    wait.resolve(explorer());
    await new Promise((resolve) => setImmediate(resolve));
    expect(models.diagnostics().sources.retained).toBe(0);
    expect(scene.skeletons).toHaveLength(0);
});

it('reserves visible demand first and retries failed speculative art when it becomes visible', async () => {
    const downloads: string[] = [];
    const models = createModels(async (url) => {
        downloads.push(String(url));
        return downloads.length === 2 ? new Response(null, { status: 503 }) : explorer();
    });
    const areas = new ModelAreas(scene, [area('ahead', 25, 'missing'), area('here', 15)], margins);
    models.update(camera, 0, areas);
    await expect.poll(() => models.diagnostics().sources.pending).toBe(0);
    expect(downloads).toEqual(['/3', '/missing/3']);
    expect(models.diagnostics().failures).toEqual([]);

    camera.position.z = 10;
    models.update(camera, 0, areas);
    await expect.poll(() => scene.skeletons.length).toBe(2);
    expect(downloads).toEqual(['/3', '/missing/3', '/missing/3']);
});
