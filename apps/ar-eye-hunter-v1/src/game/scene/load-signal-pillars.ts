import type { AssetContainer } from '@babylonjs/core/assetContainer.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import type { Scene } from '@babylonjs/core/scene.js';

import type { PillarPlacement } from './arena-world-view.ts';

interface LoadSignalPillarsInput {
    readonly scene: Scene;
    readonly url: string;
    readonly placements: readonly PillarPlacement[];
    readonly fetch: typeof fetch;
    readonly onAttached: () => void;
    readonly onRendered: () => void;
}

export async function loadSignalPillars(input: LoadSignalPillarsInput): Promise<void> {
    const { scene, url, placements } = input;
    const controller = new AbortController();
    scene.onDisposeObservable.addOnce(() => controller.abort());

    try {
        // Fetch separately so a slow download never holds the preview's scene.isReady() open.
        const [response, { LoadAssetContainerAsync }] = await Promise.all([
            input.fetch(url, { signal: controller.signal }),
            import('@babylonjs/core/Loading/sceneLoader.js'),
            import('@babylonjs/loaders/glTF/2.0/glTFLoader.js'),
            import('@babylonjs/core/Meshes/instancedMesh.js')
        ]);
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (scene.isDisposed) {
            return;
        }
        const model = await LoadAssetContainerAsync(bytes, scene, { pluginExtension: '.glb' });
        if (scene.isDisposed) {
            model.dispose();
            return;
        }
        const body = attachPillars(model, placements);
        body.onAfterRenderObservable.addOnce(input.onRendered);
    }
    catch (error) {
        if (!scene.isDisposed) {
            console.warn('Arena could not load signal-pillar', error);
        }
        return;
    }
    input.onAttached();
}

function attachPillars(model: AssetContainer, placements: readonly PillarPlacement[]): Mesh {
    const instances: TransformNode[] = [];
    try {
        const [root] = model.rootNodes;
        const body = model.meshes.find((mesh) => mesh.getTotalVertices() > 0);
        if (!(root instanceof Mesh) || !(body instanceof Mesh)) {
            throw new Error('Missing GLB body');
        }
        model.addAllToScene();
        // Copy Babylon's handedness conversion before rotating the original hierarchy.
        for (let index = 1; index < placements.length; index++) {
            const instance = root.instantiateHierarchy();
            if (!instance) {
                throw new Error('Could not instantiate pillar');
            }
            instances.push(instance);
        }
        for (const [index, pillar] of [root, ...instances].entries()) {
            const { x, z, yaw } = placements[index];
            pillar.position.set(x, 0, z);
            pillar.rotate(Vector3.Up(), yaw);
            for (const mesh of pillar.getChildMeshes()) {
                mesh.isPickable = false;
                mesh.checkCollisions = false;
            }
        }
        return body;
    }
    catch (error) {
        for (const instance of instances) {
            instance.dispose();
        }
        model.dispose();
        throw error;
    }
}
