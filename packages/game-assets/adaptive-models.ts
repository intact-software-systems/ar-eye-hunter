import type { Camera } from '@babylonjs/core/Cameras/camera.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import type { Scene } from '@babylonjs/core/scene.js';

import { Either } from '../shared/resilience/Either.ts';

import { EnvironmentReflections } from './apply-environment.ts';
import {
    computeLayoutTranslation,
    type GameLayout,
    type LayoutEnvironment,
    type LayoutPlacement
} from './layout.ts';
import type { ModelAreas } from './model-areas.ts';
import {
    ModelPlacement,
    type AdaptiveModel,
    type ModelStatus
} from './model-placement.ts';
import { computeModelProjection } from './model-projection.ts';
import {
    ModelFrameQuality,
    resolveModelLevel,
    type ModelDevice,
    type ModelLevel,
    type ModelQuality,
    type ResolvedModelQuality
} from './model-quality.ts';
import { ModelShadows } from './model-shadows.ts';
import { SceneModels } from './scene-models.ts';

export type { AdaptiveModel, ModelStatus };

export namespace AdaptiveModels {
    export interface Config {
        readonly sourceBudgetBytes?: number;
        readonly files: Readonly<Record<string, readonly ModelLevel[]>>;
        readonly baseUrl: string;
        readonly quality: ModelQuality;
        readonly fetch: typeof globalThis.fetch;
        readonly requestRedraw: () => void;
    }
    export interface PlacedModel {
        readonly placement: LayoutPlacement;
        readonly anchor: TransformNode;
        readonly model: AdaptiveModel;
    }
    export interface Diagnostics {
        readonly quality: ResolvedModelQuality;
        readonly sources: SceneModels.Diagnostics;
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
    private shadows: ModelShadows | undefined;
    private environment: LayoutEnvironment | undefined;
    private reflections: EnvironmentReflections | undefined;
    private environmentChanged = false;
    private choice: ModelQuality;
    private frames: ModelFrameQuality;
    private lastLiveDrawMs: number | undefined;
    private disposed = false;

    constructor(scene: Scene, config: AdaptiveModels.Config) {
        this.scene = scene;
        this.config = config;
        const estimatedBytes = new Map<string, number>();
        for (const levels of Object.values(config.files)) {
            for (const level of levels) {
                estimatedBytes.set(config.baseUrl + level.file, level.bytes + level.textureBytes);
            }
        }
        this.cache = new SceneModels(scene, config.fetch, {
            budgetBytes: config.sourceBudgetBytes ?? 16 * 1024 * 1024,
            estimatedBytes
        });
        this.choice = config.quality;
        const browser = globalThis.navigator;
        this.device = {
            maxTextureSize: scene.getEngine().getCaps().maxTextureSize,
            cores: browser?.hardwareConcurrency,
            memoryGB: browser && 'deviceMemory' in browser && typeof browser.deviceMemory === 'number'
                ? browser.deviceMemory
                : undefined
        };
        this.frames = new ModelFrameQuality(this.choice, this.device);
        scene.onDisposeObservable.addOnce(this.onSceneDisposed);
    }

    get quality(): ResolvedModelQuality {
        return this.frames.quality;
    }

    setQuality(choice: ModelQuality): void {
        if (this.choice !== choice) {
            this.choice = choice;
            this.frames = new ModelFrameQuality(choice, this.device);
            this.lastLiveDrawMs = undefined;
            this.environmentChanged = true;
        }
    }

    /** Supply wall-clock time between live draws before update. Motion deltas may be capped. */
    observeFrame(frameMs: number, targetMs = 1000 / 30): void {
        if (this.disposed) {
            return;
        }
        const previous = this.quality;
        this.frames.observeFrame(frameMs, targetMs);
        if (this.quality !== previous) {
            this.environmentChanged = true;
        }
    }

    /** Game views pass undefined for an idle redraw. The first live draw starts a new interval. */
    observeLiveDraw(nowMs: number | undefined): void {
        if (this.choice !== 'auto') {
            return;
        }
        if (nowMs === undefined) {
            this.resetFrameHistory();
            return;
        }
        const previous = this.lastLiveDrawMs;
        this.lastLiveDrawMs = nowMs;
        if (previous !== undefined) {
            this.observeFrame(nowMs - previous);
        }
    }

    resetFrameHistory(): void {
        this.lastLiveDrawMs = undefined;
        this.frames.reset();
    }

    setEnvironment(environment: LayoutEnvironment | undefined): void {
        if (this.environment !== environment) {
            this.environment = environment;
            this.environmentChanged = true;
        }
    }

    /** The scene's first directional light is the key. Register each floor after creating it. */
    addShadowFloor(floor: AbstractMesh, exposure?: ModelShadows.Exposure): void {
        if (this.disposed || floor.isDisposed() || floor.getScene() !== this.scene) {
            return;
        }
        if (!this.shadows) {
            const key = this.scene.lights.find((light) => light instanceof DirectionalLight);
            if (!key) {
                return;
            }
            this.shadows = new ModelShadows(key);
        }
        this.shadows.addFloor(floor, exposure);
    }

    /** Warm the distant detail band without creating a placement or pinning its source. */
    async prefetch(id: string, signal: AbortSignal): Promise<Either<Error, true>> {
        const levels = this.config.files[id] ?? [];
        const index = resolveModelLevel({
            levels,
            pixels: 0,
            previous: undefined,
            quality: this.quality,
            maxTextureSize: this.device.maxTextureSize
        });
        if (index === undefined) {
            return Either.ofLeft(new Error('No eligible level for ' + id));
        }
        return this.cache.prefetch(this.config.baseUrl + levels[index].file, signal);
    }

    place(id: string, parent: TransformNode): AdaptiveModel {
        const placement = new ModelPlacement({
            id,
            parent,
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

    /** The owner places the layout origin. Disposing that origin retires all child anchors. */
    placeLayout(
        root: TransformNode,
        layout: GameLayout | undefined,
        spanMetres?: number
    ): readonly AdaptiveModels.PlacedModel[] {
        if (this.disposed || root.isDisposed()) {
            return [];
        }
        if (!layout) {
            this.layoutFailures.add(`Missing layout ${root.name}`);
            return [];
        }
        const placed: AdaptiveModels.PlacedModel[] = [];
        // Reflect the glTF pose in Z for a left-handed Babylon scene. The loader owns the mesh.
        const sign = this.scene.useRightHandedSystem ? 1 : -1;
        for (const placement of layout.placements) {
            const { model, translation, yaw, scale } = placement;
            if (!this.config.files[model]?.length) {
                this.layoutFailures.add(`${root.name} missing model ${model}`);
                continue;
            }
            const [x, y, z] = computeLayoutTranslation(translation, layout.referenceSpanMetres, spanMetres);
            const anchor = new TransformNode(placement.anchor, this.scene);
            anchor.parent = root;
            anchor.position.set(x, y, sign * z);
            anchor.rotation.y = sign * yaw;
            anchor.scaling.setAll(scale);
            placed.push({ placement, anchor, model: this.place(model, anchor) });
        }
        return placed;
    }

    update(camera: Camera, elapsedSeconds: number, areas?: ModelAreas): void {
        if (this.disposed) {
            return;
        }
        const quality = this.quality;
        const explicitUltra = this.choice === 'ultra' && quality === 'ultra';
        if (this.environmentChanged) {
            this.environmentChanged = false;
            this.reflections?.dispose();
            this.reflections = explicitUltra && this.environment
                ? EnvironmentReflections.start(this.scene, this.environment)
                : undefined;
        }
        if (!areas && !this.placements.size && !this.shadows) {
            return;
        }
        const frame = computeModelProjection(camera, quality, this.device.maxTextureSize);
        areas?.update(this, frame.planes);
        for (const placement of this.placements) {
            placement.draw(frame, elapsedSeconds);
        }
        areas?.prefetch(this);
        this.shadows?.update(camera, explicitUltra, this.placements);
    }

    diagnostics(): AdaptiveModels.Diagnostics {
        const failures = new Set(this.layoutFailures);
        const placements = Array.from(this.placements, (placement) => placement.status());
        for (const placement of placements) {
            if (placement.error) {
                failures.add(placement.error);
            }
        }
        return { quality: this.quality, sources: this.cache.diagnostics(), placements, failures: [...failures] };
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
        this.shadows?.dispose();
        this.shadows = undefined;
        this.reflections?.dispose();
        this.reflections = undefined;
        this.cache.dispose();
    }
}
