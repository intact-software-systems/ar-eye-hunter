import { arrayEquals, jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { Sketch } from '../../drawing/extrusion.ts';
import { composeDrawing, type Drawing } from '../../layers/drawing-layers.ts';
import { withFaceFinishes, withFacePaint } from '../../materials/face-paint.ts';
import { mergeFaceFinishes } from '../../materials/merge-face-finishes.ts';
import { computeSketchEdit } from '../../parts/part-selection.ts';
import type { Terrain, TerrainMaterial } from '../../terrain/landscapes.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import { validateWorld } from '../../world/world-file.ts';

class Merge {
    conflict = false;
    choose<T>(base: T, current: T, next: T): T {
        if (jsonEquals(base, next) || jsonEquals(current, next)) {
            return current;
        }
        if (!jsonEquals(current, base)) {
            this.conflict = true;
        }
        return next;
    }
    terrain(base?: Terrain, current?: Terrain, next?: Terrain) {
        if (!base || !current || !next) {
            return this.choose(base, current, next);
        }
        const { edits: a, ...before } = base, { edits: b, ...now } = current, { edits: c, ...after } = next;
        const settings = this.choose(before, now, after);
        const edits: Record<string, TerrainMaterial> = {};
        for (const cell of new Set([...Object.keys(a), ...Object.keys(b), ...Object.keys(c)])) {
            const material = this.choose(a[cell], b[cell], c[cell]);
            if (material) {
                edits[cell] = material;
            }
        }
        return { ...settings, edits };
    }
    drawing(base: Drawing, current: Drawing, next: Drawing): Drawing {
        if (!base.layers && !current.layers && !next.layers) {
            return this.sketch(base, current, next);
        }
        const a = base.layers, b = current.layers, c = next.layers;
        if (
            !a || !b || !c || a.length !== b.length || a.length !== c.length ||
            a.some((l, i) => l.id !== b[i].id || l.id !== c[i].id)
        ) {
            return this.choose(base, current, next);
        }
        return composeDrawing(a.map((layer, i) => {
            const now = b[i], proposed = c[i];
            if (
                layer.locked !== now.locked || layer.locked !== proposed.locked || layer.visible !== now.visible ||
                layer.visible !== proposed.visible
            ) {
                return this.choose(layer, now, proposed);
            }
            const { grid: old, ...before } = layer,
                { grid: live, ...accepted } = now,
                { grid: edits, ...after } = proposed;
            return {
                ...this.choose(before, accepted, after),
                grid: old.map((ink, j) => this.choose(ink, live[j], edits[j]))
            };
        }));
    }
    sketch(base: Sketch, current: Sketch, next: Sketch): Sketch {
        if (jsonEquals(base, next)) {
            return current;
        }
        // A depth edit can move a painted end onto a different slice.
        if (
            current.depth !== next.depth && (
                (base.depth !== current.depth && !jsonEquals(base.faceInks, next.faceInks)) ||
                (base.depth !== next.depth && !jsonEquals(base.faceInks, current.faceInks))
            )
        ) {
            this.conflict = true;
        }
        const overrides = this.paints(base.overrides, current.overrides, next.overrides);
        const faces = this.paints(base.faceInks, current.faceInks, next.faceInks);
        const finishes = mergeFaceFinishes(base, current, next);
        if (!finishes) {
            this.conflict = true;
            return current;
        }
        const sketch = withFacePaint({
            ...current,
            depth: this.choose(base.depth, current.depth, next.depth),
            grid: current.grid.map((ink, i) => this.choose(base.grid[i], ink, next.grid[i])),
            overrides
        }, faces);
        return withFaceFinishes(sketch, finishes);
    }
    paints(base: Sketch['overrides'] = {}, current: Sketch['overrides'] = {}, next: Sketch['overrides'] = {}) {
        const result: Record<number, number> = {};
        for (const key of new Set([...Object.keys(base), ...Object.keys(current), ...Object.keys(next)])) {
            const i = Number(key);
            const ink = this.choose(base[i], current[i], next[i]);
            if (ink !== undefined) {
                result[i] = ink;
            }
        }
        return result;
    }
    object(base: WorldObject | undefined, current: WorldObject | undefined, next: WorldObject | undefined) {
        if (!base || !current || !next) {
            return this.choose(base, current, next);
        }
        const { sketch: a, ...before } = base, { sketch: b, ...now } = current, { sketch: c, ...after } = next;
        const sketch = this.sketch(a, b, c);
        const values = this.choose(before, now, after);
        if (values === now && sketch === b) {
            return current;
        }
        if (current.parts && !computeSketchEdit(current, sketch)) {
            this.conflict = true;
        }
        return { ...values, sketch };
    }
}
export function mergeWorld(base: FjordWorld, current: FjordWorld, next: FjordWorld): Either<string, FjordWorld> {
    if (base.id !== current.id || next.id !== current.id) {
        return Either.ofLeft('This edit belongs to another world.');
    }
    const merge = new Merge();
    const objects: WorldObject[] = [];
    const ids = computeObjectOrder(base, current, next);
    for (const id of ids) {
        const find = (world: FjordWorld) => world.objects.find((o) => o.id === id);
        const item = merge.object(find(base), find(current), find(next));
        if (item) {
            objects.push(item);
        }
    }
    const world = {
        ...current,
        objects,
        ...((base.game || current.game || next.game) ? { game: merge.choose(base.game, current.game, next.game) } : {}),
        ...((base.terrain || current.terrain || next.terrain)
            ? { terrain: merge.terrain(base.terrain, current.terrain, next.terrain) }
            : {}),
        sketch: merge.drawing(base.sketch, current.sketch, next.sketch),
        name: merge.choose(base.name, current.name, next.name)
    };
    if (merge.conflict) {
        return Either.ofLeft('Another player edited the same part. Try again.');
    }
    const issue = validateWorld(world)[0];
    return issue ? Either.ofLeft(issue) : Either.ofRight(world);
}

// Retain deleted IDs for the three-way conflict check. Only surviving objects enter the result.
function computeObjectOrder(base: FjordWorld, current: FjordWorld, next: FjordWorld): Set<string> {
    const original = base.objects.map((item) => item.id);
    const accepted = current.objects.map((item) => item.id);
    const proposed = next.objects.map((item) => item.id);
    if (arrayEquals(original, accepted)) {
        return new Set([...proposed, ...original]);
    }

    // Concurrent additions keep acceptance order. Undo can also restore an object
    // before a surviving neighbour, so insert from the last proposal entry backwards.
    let insertAt = accepted.length;
    for (let i = proposed.length - 1; i >= 0; i--) {
        const id = proposed[i];
        const position = accepted.indexOf(id);
        if (position < 0) {
            accepted.splice(insertAt, 0, id);
        }
        else {
            insertAt = position;
        }
    }
    return new Set([...accepted, ...original]);
}
