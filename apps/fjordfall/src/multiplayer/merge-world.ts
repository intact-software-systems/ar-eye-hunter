import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { Sketch } from '../drawing/extrusion.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { validateWorld } from '../world/world-file.ts';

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
    sketch(base: Sketch, current: Sketch, next: Sketch): Sketch {
        if (jsonEquals(base, next)) {
            return current;
        }
        const overrides: Record<number, number> = {};
        for (
            const key of new Set([
                ...Object.keys(base.overrides),
                ...Object.keys(current.overrides),
                ...Object.keys(next.overrides)
            ])
        ) {
            const i = Number(key);
            const ink = this.choose(base.overrides[i], current.overrides[i], next.overrides[i]);
            if (ink !== undefined) {
                overrides[i] = ink;
            }
        }
        return {
            ...current,
            depth: this.choose(base.depth, current.depth, next.depth),
            grid: current.grid.map((ink, i) => this.choose(base.grid[i], ink, next.grid[i])),
            overrides
        };
    }
    object(base: WorldObject | undefined, current: WorldObject | undefined, next: WorldObject | undefined) {
        if (!base || !current || !next) {
            return this.choose(base, current, next);
        }
        const { sketch: a, ...before } = base, { sketch: b, ...now } = current, { sketch: c, ...after } = next;
        const sketch = this.sketch(a, b, c);
        const values = this.choose(before, now, after);
        return values === now && sketch === b ? current : { ...values, sketch };
    }
}
export function mergeWorld(base: FjordWorld, current: FjordWorld, next: FjordWorld): Either<string, FjordWorld> {
    if (base.id !== current.id || next.id !== current.id) {
        return Either.ofLeft('This edit belongs to another world.');
    }
    const merge = new Merge();
    const objects: WorldObject[] = [];
    const ids = new Set([...current.objects, ...next.objects, ...base.objects].map((o) => o.id));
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
        sketch: merge.sketch(base.sketch, current.sketch, next.sketch),
        name: merge.choose(base.name, current.name, next.name)
    };
    if (merge.conflict) {
        return Either.ofLeft('Another player edited the same part. Try again.');
    }
    const issue = validateWorld(world)[0];
    return issue ? Either.ofLeft(issue) : Either.ofRight(world);
}
