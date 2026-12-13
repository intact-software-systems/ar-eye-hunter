import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color4 } from '@babylonjs/core/Maths/math.color.js';
import type { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import type { Scene } from '@babylonjs/core/scene.js';

import type { AdaptiveModel } from './adaptive-models.ts';

export namespace ExplorerOutfit {
    export interface Selection {
        readonly headlamp: boolean;
        readonly shoulderGuard: boolean;
    }
}

/** Keep one selection per placement. The placement owns the lifetime of equipped pieces. */
export class ExplorerOutfit {
    private readonly explorer: AdaptiveModel;
    private readonly scene: Scene;
    private headlamp: Mesh | undefined;
    private shoulderGuard: Mesh | undefined;

    constructor(explorer: AdaptiveModel, scene: Scene) {
        this.explorer = explorer;
        this.scene = scene;
    }

    update({ headlamp, shoulderGuard }: ExplorerOutfit.Selection): void {
        if (headlamp !== Boolean(this.headlamp)) {
            this.headlamp?.dispose();
            this.headlamp = headlamp ? this.attachHeadlamp() : undefined;
        }
        if (shoulderGuard !== Boolean(this.shoulderGuard)) {
            this.shoulderGuard?.dispose();
            this.shoulderGuard = shoulderGuard ? this.attachShoulderGuard() : undefined;
        }
    }

    private attachHeadlamp(): Mesh | undefined {
        const housing = new Color4(0.04, 0.08, 0.14, 1);
        const brass = new Color4(0.95, 0.36, 0.04, 1);
        const lamp = MeshBuilder.CreateCylinder('helmet-lamp', {
            height: 0.22,
            diameterBottom: 0.11,
            diameterTop: 0.15,
            tessellation: 10,
            subdivisions: 3,
            hasRings: true,
            faceColors: [housing, brass, housing, brass, new Color4(1, 0.93, 0.58, 1)]
        }, this.scene);
        lamp.rotation.x = Math.PI / 2;
        lamp.position.set(0, 0.424, 0.094);
        const material = attachExplorerItem(this.explorer, 'Head', lamp);
        if (!material) {
            return undefined;
        }
        material.emissiveColor.set(0.8, 0.66, 0.38);
        return lamp;
    }

    private attachShoulderGuard(): Mesh | undefined {
        const enamel = new Color4(0.04, 0.64, 0.83, 1);
        const trim = new Color4(0.02, 0.06, 0.13, 1);
        const guard = MeshBuilder.CreateCylinder('shoulder-guard', {
            height: 0.15,
            diameterBottom: 0.21,
            diameterTop: 0.32,
            tessellation: 8,
            subdivisions: 3,
            hasRings: true,
            faceColors: [enamel, enamel, trim, enamel, trim]
        }, this.scene);
        guard.position.set(0.045, -0.036, 0);
        return attachExplorerItem(this.explorer, 'Arm.L', guard) ? guard : undefined;
    }
}

export function attachExplorerItem(explorer: AdaptiveModel, joint: string, mesh: Mesh): StandardMaterial | undefined {
    if (!explorer.attachItem(joint, mesh)) {
        mesh.dispose();
        return undefined;
    }
    const scene = mesh.getScene();
    const material = new StandardMaterial(mesh.name, scene);
    mesh.material = material;
    mesh.isPickable = false;
    mesh.onDisposeObservable.addOnce(() => {
        // A recursive parent teardown may already have retired the material.
        if (scene.materials.includes(material)) {
            material.dispose();
        }
    });
    return material;
}
