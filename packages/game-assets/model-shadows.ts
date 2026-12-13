import type { Camera } from '@babylonjs/core/Cameras/camera.js';
import type { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator.js';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh.js';

import type { AdaptiveModel } from './model-placement.ts';
import type { SceneModel } from './scene-models.ts';

interface FloorReceiver {
    readonly exposure: ModelShadows.Exposure | undefined;
    readonly remove: () => void;
    previouslyReceivedShadows: boolean;
}

export namespace ModelShadows {
    export interface Exposure {
        readonly material: StandardMaterial;
        readonly emissive: number;
        readonly diffuse: number;
    }
}

export class ModelShadows {
    private readonly key: DirectionalLight;
    private readonly floors = new Map<AbstractMesh, FloorReceiver>();
    private readonly exposures = new Map<StandardMaterial, FloorExposure>();
    private readonly centre = new Vector3();
    private readonly forward: Vector3;
    private readonly nearby: SceneModel[] = [];
    private active: ShadowPass | undefined;

    constructor(key: DirectionalLight) {
        this.key = key;
        this.forward = Vector3.Forward(key.getScene().useRightHandedSystem);
    }

    addFloor(floor: AbstractMesh, exposure: ModelShadows.Exposure | undefined): void {
        if (this.floors.has(floor)) {
            return;
        }
        const receiver = {
            exposure,
            previouslyReceivedShadows: floor.receiveShadows,
            remove: () => this.removeFloor(floor)
        };
        this.floors.set(floor, receiver);
        floor.onDisposeObservable.addOnce(receiver.remove);
        if (this.active) {
            this.enableFloor(floor, receiver);
        }
    }

    update(camera: Camera, enabled: boolean, placements: ReadonlySet<AdaptiveModel>): void {
        if (!enabled || !this.floors.size || this.key.isDisposed()) {
            this.stop();
            return;
        }
        if (!this.active) {
            const engine = camera.getEngine();
            if (engine.version < 2 || !engine.getCaps().depthTextureExtension || this.key.getShadowGenerator()) {
                return;
            }
            this.active = new ShadowPass(this.key);
            for (const [floor, receiver] of this.floors) {
                this.enableFloor(floor, receiver);
            }
        }
        camera.getDirectionToRef(this.forward, this.centre);
        this.centre.normalize().scaleInPlace(8).addInPlace(camera.globalPosition);
        this.centre.y = 0;
        this.active.focus(this.centre);
        for (const { model } of placements) {
            if (!model?.isEnabled()) {
                continue;
            }
            model.computeWorldMatrix(true);
            if (this.distanceSquared(model) < 13 * 13) {
                this.nearby.push(model);
            }
        }
        this.nearby.sort((a, b) => this.distanceSquared(a) - this.distanceSquared(b));
        this.active.cast(this.nearby);
        this.nearby.length = 0;
    }

    dispose(): void {
        this.stop();
        for (const [floor, receiver] of this.floors) {
            floor.onDisposeObservable.removeCallback(receiver.remove);
        }
        this.floors.clear();
    }

    private distanceSquared(model: SceneModel): number {
        return Vector3.DistanceSquared(model.absolutePosition, this.centre);
    }

    private enableFloor(floor: AbstractMesh, receiver: FloorReceiver): void {
        receiver.previouslyReceivedShadows = floor.receiveShadows;
        floor.receiveShadows = true;
        const { exposure } = receiver;
        if (exposure) {
            const colours = this.exposures.get(exposure.material) ?? new FloorExposure(exposure.material);
            this.exposures.set(exposure.material, colours);
            colours.apply(exposure);
        }
    }

    private removeFloor(floor: AbstractMesh): void {
        const exposure = this.floors.get(floor)?.exposure;
        this.floors.delete(floor);
        const colours = exposure && this.exposures.get(exposure.material);
        if (!colours) {
            return;
        }

        // One material has one colour. The last remaining registration supplies its exposure.
        let last: ModelShadows.Exposure | undefined;
        for (const receiver of this.floors.values()) {
            if (receiver.exposure?.material === exposure.material) {
                last = receiver.exposure;
            }
        }
        if (last) {
            colours.apply(last);
            return;
        }
        colours.restore();
        this.exposures.delete(exposure.material);
    }

    private stop(): void {
        if (!this.active) {
            return;
        }
        this.active.dispose();
        this.active = undefined;
        for (const [floor, receiver] of this.floors) {
            floor.receiveShadows = receiver.previouslyReceivedShadows;
        }
        for (const colours of this.exposures.values()) {
            colours.restore();
        }
        this.exposures.clear();
    }
}

class FloorExposure {
    private readonly material: StandardMaterial;
    private readonly emissive;
    private readonly diffuse;

    constructor(material: StandardMaterial) {
        this.material = material;
        this.emissive = material.emissiveColor.clone();
        this.diffuse = material.diffuseColor.clone();
    }

    apply(exposure: ModelShadows.Exposure): void {
        this.emissive.scaleToRef(exposure.emissive, this.material.emissiveColor);
        this.diffuse.scaleToRef(exposure.diffuse, this.material.diffuseColor);
    }

    restore(): void {
        this.material.emissiveColor.copyFrom(this.emissive);
        this.material.diffuseColor.copyFrom(this.diffuse);
    }
}

class ShadowPass {
    private readonly key: DirectionalLight;
    private readonly generator: ShadowGenerator;
    private readonly position: Vector3;
    private readonly size: number;
    private readonly near: number;
    private readonly far: number;

    constructor(key: DirectionalLight) {
        this.key = key;
        this.position = key.position.clone();
        this.size = key.shadowFrustumSize;
        this.near = key.shadowMinZ;
        this.far = key.shadowMaxZ;
        key.shadowFrustumSize = 22;
        key.shadowMinZ = 4;
        key.shadowMaxZ = 50;
        this.generator = new ShadowGenerator(1024, key);
        this.generator.usePercentageCloserFiltering = true;
        this.generator.bias = 0.0004;
        this.generator.normalBias = 0.025;
        this.generator.setDarkness(0.08);
    }

    focus(centre: Vector3): void {
        this.key.direction.normalizeToRef(this.key.position);
        this.key.position.scaleInPlace(-24).addInPlace(centre);
    }

    cast(nearby: readonly SceneModel[]): void {
        const list = this.generator.getShadowMap()?.renderList;
        if (!list) {
            return;
        }
        // Babylon dirties the whole scene when a render list goes from empty to nonempty.
        // Replace in place so an unchanged list never crosses that boundary.
        let count = 0;
        for (const model of nearby) {
            for (const mesh of model.getChildMeshes()) {
                if (!mesh.getTotalVertices() || !mesh.isVisible || !mesh.isEnabled()) {
                    continue;
                }
                if (count === list.length) {
                    list.push(mesh);
                }
                else {
                    list[count] = mesh;
                }
                count++;
                if (count === 16) {
                    return;
                }
            }
        }
        if (count < list.length) {
            list.splice(count);
        }
    }

    dispose(): void {
        this.generator.dispose();
        this.key.position.copyFrom(this.position);
        this.key.shadowFrustumSize = this.size;
        this.key.shadowMinZ = this.near;
        this.key.shadowMaxZ = this.far;
    }
}
