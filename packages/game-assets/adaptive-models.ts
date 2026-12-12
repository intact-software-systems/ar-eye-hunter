import type { Camera } from '@babylonjs/core/Cameras/camera.js';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import type { Scene } from '@babylonjs/core/scene.js';

import { accumulateInitialMotion, type ModelMotion } from './model-playback.ts';
import {
    computeModelProjection,
    ProjectedModelBounds,
    type ModelProjection
} from './model-projection.ts';
import {
    modelProfiles,
    resolveModelLevel,
    resolveModelQuality,
    resolvePoseInterval,
    type ModelDevice,
    type ModelLevel,
    type ModelQuality,
    type ResolvedModelQuality
} from './model-quality.ts';
import { SceneModels, type SceneModel } from './scene-models.ts';

export interface AdaptiveModel {
    readonly model: SceneModel | undefined;
    readonly level: number | undefined;
    readonly error: Error | undefined;
    /** Supply accepted actor movement before the scene's next update. */
    update(motion: ModelMotion): void;
    dispose(): void;
}

export interface ModelStatus {
    readonly id: string;
    readonly level: number | undefined;
    readonly wanted: number | undefined;
    readonly pixels: number;
    readonly clip: string | undefined;
    readonly samples: number;
    readonly visible: boolean;
    readonly error: string | undefined;
}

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
    }
}

export class AdaptiveModels {
    private readonly cache: SceneModels;
    private readonly config: AdaptiveModels.Config;
    private readonly device: ModelDevice;
    private readonly scene: Scene;
    private readonly placements = new Set<Placement>();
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
        const placement = new Placement({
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
        return { quality: this.quality, placements: Array.from(this.placements, (placement) => placement.status()) };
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

namespace Placement {
    export interface Config {
        readonly id: string;
        readonly parent: TransformNode;
        readonly heightMetres: number;
        readonly levels: readonly ModelLevel[];
        readonly baseUrl: string;
        readonly cache: SceneModels;
        readonly requestRedraw: () => void;
        readonly remove: (placement: Placement) => void;
    }
}

class Placement implements AdaptiveModel {
    readonly config: Placement.Config;
    private readonly bounds = new ProjectedModelBounds();
    private readonly onParentDisposed = () => this.dispose();
    private readonly failures = new Map<number, Error>();
    private wanted: number | undefined;
    private pending: AbortController | undefined;
    private motion: ModelMotion | undefined;
    private lastSpeed = 0;
    private initialMotion: ModelMotion = { elapsedSeconds: 0, speed: 0 };
    private pixels = 0;
    model: SceneModel | undefined;
    level: number | undefined;
    error: Error | undefined;

    constructor(config: Placement.Config) {
        this.config = config;
        config.parent.onDisposeObservable.addOnce(this.onParentDisposed);
    }

    update(motion: ModelMotion): void {
        this.motion = motion;
    }

    draw(frame: ModelProjection, elapsedSeconds: number): void {
        const { parent, levels } = this.config;
        const motion = this.motion ?? (elapsedSeconds > 0 ? { elapsedSeconds, speed: 0 } : undefined);
        this.motion = undefined;
        this.pixels = parent.isEnabled() ? this.bounds.computePixels(parent, this.config.heightMetres, frame) : 0;
        const wanted = this.pixels > 0
            ? resolveModelLevel({
                levels,
                pixels: this.pixels,
                previous: this.wanted,
                quality: frame.quality,
                maxTextureSize: frame.maxTextureSize
            })
            : undefined;
        if (wanted !== this.wanted) {
            this.select(wanted);
        }
        if (motion) {
            this.lastSpeed = motion.speed;
        }
        if (!this.model || this.level === undefined) {
            if (motion) {
                this.initialMotion = accumulateInitialMotion(this.initialMotion, motion);
            }
            return;
        }
        const wasVisible = this.model.isEnabled(false);
        const visible = wanted !== undefined &&
            levels[this.level].textureSize <= modelProfiles[frame.quality].textureSize;
        if (visible !== wasVisible) {
            this.model.setEnabled(visible);
        }
        if (motion || (visible && !wasVisible)) {
            const interval = !visible ? Infinity : !wasVisible ? 0 : resolvePoseInterval(this.pixels);
            this.model.update(motion ?? { elapsedSeconds: 0, speed: this.lastSpeed }, interval);
        }
    }

    status(): ModelStatus {
        return {
            id: this.config.id,
            level: this.level,
            wanted: this.wanted,
            pixels: this.pixels,
            clip: this.model?.clip,
            samples: this.model?.samples ?? 0,
            visible: this.model?.isEnabled() ?? false,
            error: this.error?.message
        };
    }

    dispose(): void {
        this.config.parent.onDisposeObservable.removeCallback(this.onParentDisposed);
        this.pending?.abort();
        this.model?.dispose();
        this.model = undefined;
        this.level = undefined;
        this.config.remove(this);
    }

    private select(wanted: number | undefined): void {
        this.pending?.abort();
        this.wanted = wanted;
        this.error = wanted === undefined ? undefined : this.failures.get(wanted);
        if (wanted === undefined || wanted === this.level || this.error) {
            return;
        }
        this.pending = new AbortController();
        void this.replace(wanted, this.pending.signal);
    }

    private async replace(level: number, signal: AbortSignal): Promise<void> {
        const { cache, parent, levels, baseUrl, requestRedraw } = this.config;
        const url = baseUrl + levels[level].file;
        const result = await cache.attach(url, parent, signal);
        const next = result.right;
        if (signal.aborted || parent.isDisposed()) {
            next?.dispose();
            return;
        }
        if (!parent.isEnabled()) {
            this.wanted = undefined;
            next?.dispose();
            return;
        }
        if (!next || (this.model && !next.resumeFrom(this.model))) {
            next?.dispose();
            this.error = result.left ?? new Error('Incompatible playback for ' + url);
            this.failures.set(level, this.error);
        }
        else {
            if (this.model) {
                this.model.dispose();
            }
            else {
                next.update(this.initialMotion);
            }
            this.model = next;
            this.level = level;
        }
        requestRedraw();
    }
}
