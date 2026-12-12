import type { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

import type { Clip } from './model-blend.ts';
import { computeModelMotion, type ModelMotion, type ModelMotionState } from './model-motion.ts';
import { ProjectedModelBounds, type ModelProjection } from './model-projection.ts';
import {
    modelProfiles,
    resolveModelLevel,
    resolvePoseInterval,
    type ModelLevel
} from './model-quality.ts';
import type { SceneModel, SceneModels } from './scene-models.ts';

export interface AdaptiveModel {
    /** While loading, report the whole-body state until the rig confirms support for layers. */
    readonly baseClip: Clip | undefined;
    /** Cosmetic Interact midpoints reached over this placement's lifetime. */
    readonly interactions: number;
    readonly model: SceneModel | undefined;
    readonly level: number | undefined;
    readonly error: Error | undefined;
    /**
     * Accept a fresh, unparented item in joint-local coordinates. On success the placement
     * owns parenting, enabled state and disposal. Dispose the item to remove it early.
     * A pending or absent joint keeps its items hidden.
     */
    attachItem(name: string, item: TransformNode): boolean;
    /** Supply accepted actor movement before the scene's next update. */
    update(motion: ModelMotion): void;
    dispose(): void;
}

export interface ModelStatus {
    readonly id: string;
    readonly level: number | undefined;
    readonly wanted: number | undefined;
    readonly pixels: number;
    readonly clip: Clip | undefined;
    readonly baseClip: Clip | undefined;
    readonly samples: number;
    readonly interactions: number;
    readonly visible: boolean;
    readonly error: string | undefined;
}

export namespace ModelPlacement {
    export interface Config {
        readonly id: string;
        readonly parent: TransformNode;
        readonly levels: readonly ModelLevel[];
        readonly baseUrl: string;
        readonly cache: SceneModels;
        readonly requestRedraw: () => void;
        readonly remove: (placement: ModelPlacement) => void;
    }
}

export class ModelPlacement implements AdaptiveModel {
    private readonly config: ModelPlacement.Config;
    private readonly bounds = new ProjectedModelBounds();
    private readonly onParentDisposed = () => this.dispose();
    private readonly failures = new Map<number, Error>();
    private readonly items = new Map<TransformNode, string>();
    private disposed = false;
    private wanted: number | undefined;
    private pending: AbortController | undefined;
    private motion: ModelMotion | undefined;
    private lastSpeed = 0;
    private initialMotion: ModelMotionState | undefined;
    private layeredMotion: ModelMotionState | undefined;
    private pixels = 0;
    model: SceneModel | undefined;
    level: number | undefined;
    error: Error | undefined;

    constructor(config: ModelPlacement.Config) {
        this.config = config;
        config.parent.onDisposeObservable.addOnce(this.onParentDisposed);
    }

    get baseClip(): Clip | undefined {
        return this.model?.baseClip ?? this.initialMotion?.clip;
    }

    get interactions(): number {
        return this.model?.interactionMarker?.count ?? this.initialMotion?.marker.count ?? 0;
    }

    attachItem(name: string, item: TransformNode): boolean {
        const { parent } = this.config;
        if (
            this.disposed || item.isDisposed() || item.parent || item.getScene() !== parent.getScene() ||
            parent === item || parent.isDescendantOf(item)
        ) {
            return false;
        }
        this.items.set(item, name);
        item.onDisposeObservable.addOnce(() => this.items.delete(item));
        this.bindItem(item, this.model?.joint(name));
        return true;
    }

    private bindItem(item: TransformNode, joint: TransformNode | undefined): void {
        item.parent = joint ?? this.config.parent;
        item.setEnabled(Boolean(joint));
    }

    update(motion: ModelMotion): void {
        this.motion = motion;
    }

    draw(frame: ModelProjection, elapsedSeconds: number): void {
        const { parent, levels } = this.config;
        const motion = this.motion ?? (elapsedSeconds > 0 ? { elapsedSeconds, speed: 0 } : undefined);
        this.motion = undefined;
        this.pixels = levels.length && parent.isEnabled()
            ? this.bounds.computePixels(parent, levels[0].heightMetres, frame)
            : 0;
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
            this.advancePending(motion);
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
            baseClip: this.baseClip,
            samples: this.model?.samples ?? 0,
            interactions: this.interactions,
            visible: this.model?.isEnabled() ?? false,
            error: this.error?.message
        };
    }

    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.config.parent.onDisposeObservable.removeCallback(this.onParentDisposed);
        this.pending?.abort();
        for (const item of this.items.keys()) {
            item.dispose();
        }
        this.model?.dispose();
        this.model = undefined;
        this.level = undefined;
        this.config.remove(this);
    }

    private advancePending(motion: ModelMotion | undefined): void {
        const durations = this.config.levels[0]?.clipSeconds;
        if (!durations || (!motion && this.initialMotion)) {
            return;
        }
        motion ??= { elapsedSeconds: 0, speed: 0 };
        // Only the decoded skeleton tells us whether the first interaction can be layered.
        if (this.layeredMotion || (motion.action === 'Interact' && durations.Interact)) {
            this.layeredMotion = computeModelMotion(this.layeredMotion ?? this.initialMotion, motion, {
                durations,
                layered: true
            });
        }
        this.initialMotion = computeModelMotion(this.initialMotion, motion, { durations, layered: false });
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
        if (
            !next ||
            !(this.model ? next.resumeFrom(this.model) : next.startMotion(this.initialMotion, this.layeredMotion))
        ) {
            next?.dispose();
            this.error = result.left ?? new Error('Incompatible playback for ' + url);
            this.failures.set(level, this.error);
        }
        else {
            for (const [item, name] of this.items) {
                this.bindItem(item, next.joint(name));
            }
            this.model?.dispose();
            this.initialMotion = undefined;
            this.layeredMotion = undefined;
            this.model = next;
            this.level = level;
        }
        requestRedraw();
    }
}
