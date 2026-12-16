import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { Scene } from '@babylonjs/core/scene.js';
import { NodeIO } from '@gltf-transform/core';

import type { PreparedAssetLevel } from '../../../scripts/prepare-game-assets/optimize-asset.ts';
import { SceneModels, type SceneModel } from '../../game-assets/scene-models.ts';

import { prepareModelLevels } from './prepare-model-levels.ts';

export const explorer = 'rallar-explorer';
export const alternate = 'alternate-rig';

export async function prepareExplorer(): Promise<Map<string, PreparedAssetLevel>> {
    const level = (await prepareModelLevels(explorer))[0];
    const io = new NodeIO();
    const document = await io.readBinary(level.bytes);
    document.getRoot().listNodes().find((node) => node.getName() === 'Chest')!.setName('Torso');
    return new Map([[explorer, level], [alternate, { ...level, bytes: await io.writeBinary(document) }]]);
}

export class ModelScene {
    readonly engine = new NullEngine();
    readonly scene = new Scene(this.engine);
    readonly parent = new TransformNode('parent', this.scene);
    readonly models: SceneModels;
    private readonly prepared: ReadonlyMap<string, PreparedAssetLevel>;

    constructor(prepared: ReadonlyMap<string, PreparedAssetLevel>) {
        this.prepared = prepared;
        this.models = new SceneModels(this.scene, async (url) => this.response(String(url)));
    }

    response(id: string): Response {
        return new Response(Uint8Array.from(this.prepared.get(id)?.bytes ?? []));
    }

    async attach(id: string, parent = this.parent): Promise<SceneModel> {
        const result = await this.models.attach(id, parent);
        if (!result.right) {
            throw result.left;
        }
        return result.right;
    }
}

export function world(actor: SceneModel, name: string): number[] {
    return Array.from(actor.joint(name)!.computeWorldMatrix(true).m);
}
