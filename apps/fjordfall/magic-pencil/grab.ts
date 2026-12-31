import type { Point, Point3 } from '../creature/clay.ts';
import type { Edit } from '../living-clay/creation.ts';
import type { View } from './view.ts';

export class Grab {
    held = false;
    private pulling = false;
    private readonly first: Point;
    private readonly anchor: Point3;
    private last: Point;
    private ink: Point3[];
    constructor(point: Point, anchor: Point3) {
        this.first = this.last = point;
        this.anchor = anchor;
        this.ink = [anchor];
    }
    move(p: Point, view: Pick<View, 'hit' | 'drag'>): Edit {
        const dx = p.x - this.first.x, dy = p.y - this.first.y;
        const tap = Math.hypot(dx, dy) < 8;
        if (!this.held && !this.pulling) {
            const hit = view.hit(p);
            if (hit) {
                this.last = p;
                if (!tap && hit.distanceToSquared(this.ink.at(-1)!) > .0004) {
                    if (this.ink.length === 256) {
                        this.ink = this.ink.filter((_, i) => i % 2 === 0);
                    }
                    this.ink.push({ x: hit.x, y: hit.y, z: hit.z });
                }
            }
            if (hit || tap || Math.hypot(p.x - this.last.x, p.y - this.last.y) < 12) {
                return { kind: 'paint', points: this.ink };
            }
            this.pulling = true;
        }
        const from = this.anchor;
        const kind = this.held ? (tap ? 'press' : 'bend') : 'pull';
        const delta = view.drag(dx, dy);
        if (kind === 'press') {
            delta.crossVectors(view.drag(0, 1), view.drag(1, 0)).setLength(-.18);
        }
        if (kind === 'bend') {
            delta.clampLength(0, .55);
        }
        const { x, y, z } = delta.add(from).clampScalar(-1.68, 1.68);
        return { kind, from, to: { x, y, z } };
    }
}
