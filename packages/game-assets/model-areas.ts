import type { Plane } from '@babylonjs/core/Maths/math.plane.js';
import type { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import type { Scene } from '@babylonjs/core/scene.js';

import type { AdaptiveModels } from './adaptive-models.ts';
import type { GameLayout } from './layout.ts';

interface Area {
    readonly definition: ModelAreas.Definition;
    root: TransformNode | undefined;
    approach: AbortController | undefined;
}

export namespace ModelAreas {
    export interface Definition {
        readonly id: string;
        readonly layout: GameLayout;
        readonly origin: Vector3;
        /** World-axis bounds around the origin, including all local motion. */
        readonly halfExtent: Vector3;
        readonly spanMetres: number;
        /** Called once per visit. Parent local visuals here for automatic retirement. */
        readonly onEnter: (root: TransformNode) => void;
    }

    export interface Margins {
        readonly approachMetres: number;
        readonly exitMetres: number;
    }
}

export class ModelAreas {
    private readonly scene: Scene;
    private readonly areas: Area[];
    private readonly margins: ModelAreas.Margins;
    private readonly approaching: Area[] = [];
    private readonly onSceneDisposed = () => this.dispose();

    constructor(scene: Scene, definitions: readonly ModelAreas.Definition[], margins: ModelAreas.Margins) {
        this.scene = scene;
        this.areas = definitions.map((definition) => ({ definition, root: undefined, approach: undefined }));
        this.margins = margins;
        scene.onDisposeObservable.addOnce(this.onSceneDisposed);
    }

    get activeIds(): readonly string[] {
        return this.areas.filter((area) => area.root).map((area) => area.definition.id);
    }

    update(models: AdaptiveModels, planes: readonly Plane[]): void {
        for (const area of this.areas) {
            const distance = computeFrustumGap(area.definition, planes);
            if (distance > this.margins.exitMetres) {
                retireArea(area);
                continue;
            }
            if (area.root) {
                continue;
            }
            if (distance <= 0) {
                const { id, origin, layout, spanMetres, onEnter } = area.definition;
                const root = new TransformNode(id, this.scene);
                area.root = root;
                root.position.copyFrom(origin);
                models.placeLayout(root, layout, spanMetres);
                onEnter(root);
            }
            else if (!area.approach && distance <= this.margins.approachMetres) {
                this.approaching.push(area);
            }
        }
    }

    /** Reserve slots for visible placements first. A shared warm-up survives entry until departure. */
    prefetch(models: AdaptiveModels): void {
        for (const area of this.approaching) {
            area.approach = new AbortController();
            const ids = new Set(area.definition.layout.placements.map(({ model }) => model));
            for (const id of ids) {
                // A failed speculative load leaves the visible placement free to retry.
                void models.prefetch(id, area.approach.signal);
            }
        }
        this.approaching.length = 0;
    }

    dispose(): void {
        this.scene.onDisposeObservable.removeCallback(this.onSceneDisposed);
        for (const area of this.areas) {
            retireArea(area);
        }
        this.areas.length = 0;
        this.approaching.length = 0;
    }
}

function retireArea(area: Area): void {
    area.approach?.abort();
    area.approach = undefined;
    area.root?.dispose();
    area.root = undefined;
}

/** Largest separating plane distance for the area box. A nonpositive gap admits partial overlaps. */
function computeFrustumGap({ origin, halfExtent }: ModelAreas.Definition, planes: readonly Plane[]): number {
    let gap = -Infinity;
    for (const plane of planes) {
        const { x, y, z } = plane.normal;
        const radius = Math.abs(x) * halfExtent.x + Math.abs(y) * halfExtent.y + Math.abs(z) * halfExtent.z;
        gap = Math.max(gap, -plane.dotCoordinate(origin) - radius);
    }
    return gap;
}
