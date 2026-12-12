import type { Camera } from '@babylonjs/core/Cameras/camera.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import type { Scene } from '@babylonjs/core/scene.js';

import type { LayoutPlacement } from './layout.ts';
import { ModelPlacement, type AdaptiveModel, type ModelStatus } from './model-placement.ts';
import { computeModelProjection } from './model-projection.ts';
import {
    resolveModelQuality,
    type ModelDevice,
    type ModelLevel,
    type ModelQuality,
    type ResolvedModelQuality
} from './model-quality.ts';
import { SceneModels } from './scene-models.ts';

export type { AdaptiveModel, ModelStatus };

export namespace AdaptiveModels {
    export interface Config {
        readonly files: Readonly<Record<string, readonly ModelLevel[]>>;
        readonly baseUrl: string;
        readonly quality: ModelQuality;
        readonly fetch: typeof globalThis.fetch;
        readonly requestRedraw: () => void;
    }
    export interface Diagnostics {
        readonly quality: ResolvedModelQuality;
        readonly placements: readonly ModelStatus[];
        readonly failures: readonly string[];
    }
}

export class AdaptiveModels {
    private readonly cache: SceneModels;
    private readonly config: AdaptiveModels.Config;
    private readonly device: ModelDevice;
    private readonly scene: Scene;
    private readonly placements = new Set<ModelPlacement>();
    private readonly layoutFailures = new Set<string>();
    private readonly onSceneDisposed = () => this.dispose();
    private choice: ModelQuality;
    private disposed = false;

    constructor(scene: Scene, config: AdaptiveModels.Config) {
        this.scene = scene;
        this.config = config;
        this.cache = new SceneModels(scene, config.fetch);
        this.choice = config.quality;
        const browser = globalThis.navigator;
        this.device = {
            maxTextureSize: scene.getEngine().getCaps().maxTextureSize,
            cores: browser?.hardwareConcurrency,
            memoryGB: browser && 'deviceMemory' in browser && typeof browser.deviceMemory === 'number'
                ? browser.deviceMemory
                : undefined
        };
        scene.onDisposeObservable.addOnce(this.onSceneDisposed);
    }

    get quality(): ResolvedModelQuality {
        return resolveModelQuality(this.choice, this.device);
    }

    setQuality(choice: ModelQuality): void {
        this.choice = choice;
    }

    place(id: string, parent: TransformNode, heightMetres: number): AdaptiveModel {
        const placement = new ModelPlacement({
            id,
            parent,
            heightMetres,
            levels: this.config.files[id] ?? [],
            baseUrl: this.config.baseUrl,
            cache: this.cache,
            requestRedraw: this.config.requestRedraw,
            remove: (model) => this.placements.delete(model)
        });
        if (this.disposed || parent.isDisposed()) {
            placement.dispose();
        }
        else {
            this.placements.add(placement);
        }
        return placement;
    }

    /** The owner places the layout origin. The room's lifetime owns all its child anchors. */
    placeLayout(
        root: TransformNode,
        placements: readonly LayoutPlacement[] | undefined,
        heights: ReadonlyMap<string, number>
    ): void {
        if (this.disposed || root.isDisposed()) {
            return;
        }
        if (!placements) {
            this.layoutFailures.add(`Missing layout ${root.name}`);
            return;
        }
        for (const placement of placements) {
            const { model, translation, yaw, scale } = placement;
            const height = heights.get(model);
            if (height === undefined || !Number.isFinite(height) || height <= 0) {
                this.layoutFailures.add(`${root.name} requires a measured height for ${model}`);
                continue;
            }
            if (!this.config.files[model]?.length) {
                this.layoutFailures.add(`${root.name} missing model ${model}`);
                continue;
            }
            const anchor = new TransformNode(placement.anchor, this.scene);
            anchor.parent = root;
            // Reflect the glTF pose in Z for a left-handed Babylon scene. The loader owns the mesh.
            const sign = this.scene.useRightHandedSystem ? 1 : -1;
            anchor.position.set(translation[0], translation[1], sign * translation[2]);
            anchor.rotation.y = sign * yaw;
            anchor.scaling.setAll(scale);
            this.place(model, anchor, height);
        }
    }

    update(camera: Camera, elapsedSeconds: number): void {
        if (!this.placements.size) {
            return;
        }
        const frame = computeModelProjection(camera, this.quality, this.device.maxTextureSize);
        for (const placement of this.placements) {
            placement.draw(frame, elapsedSeconds);
        }
    }

    diagnostics(): AdaptiveModels.Diagnostics {
        const failures = new Set(this.layoutFailures);
        const placements = Array.from(this.placements, (placement) => placement.status());
        for (const placement of placements) {
            if (placement.error) {
                failures.add(placement.error);
            }
        }
        return { quality: this.quality, placements, failures: [...failures] };
    }

    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.scene.onDisposeObservable.removeCallback(this.onSceneDisposed);
        for (const placement of this.placements) {
            placement.dispose();
        }
        this.cache.dispose();
    }
}
