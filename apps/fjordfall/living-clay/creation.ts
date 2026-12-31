import type { Point, Point3 } from '../creature/clay.ts';
import { noodle } from '../friend/noodle.ts';
import { softOutline } from '../friend/soft-outline.ts';
import { ClayVolume } from './clay-volume.ts';
import { canFly, pigment, wings } from './features.ts';

export type Edit = { kind: 'pull' | 'bend' | 'press'; from: Point3; to: Point3; } | {
    kind: 'paint';
    points: Point3[];
};
export interface Drawing {
    stroke: readonly Point[];
    puff: boolean;
    edits: Edit[][];
}

function normalize(points: readonly Point[]) {
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const width = Math.max(...xs) - Math.min(...xs);
    const height = Math.max(...ys) - Math.min(...ys);
    const scale = 1.96 / Math.max(width, height);
    const cx = Math.min(...xs) + width / 2;
    const cy = Math.min(...ys) + height / 2;
    return points.map(({ x, y }) => ({ x: (x - cx) * scale, y: (y - cy) * scale }));
}

function validPoint(p: Point3) {
    return p && Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) <= 2 &&
        [p.x, p.y, p.z].every(Number.isFinite);
}

function validEdit(edit: Edit) {
    if (!edit) {
        return false;
    }
    if (edit.kind === 'paint') {
        return Array.isArray(edit.points) && edit.points.length > 0 && edit.points.length <= 256 &&
            edit.points.every(validPoint);
    }
    return (edit.kind === 'bend' || edit.kind === 'pull' || edit.kind === 'press') && validPoint(edit.from) &&
        validPoint(edit.to);
}

export class Creation {
    private readonly source: Drawing;
    private readonly history: ClayVolume[] = [];
    volume: ClayVolume;

    private constructor(volume: ClayVolume, source: Drawing) {
        this.volume = volume;
        this.source = source;
    }

    static draw(stroke: readonly Point[], puff = false) {
        if (
            !Array.isArray(stroke) || stroke.length < 2 || stroke.length > 512 ||
            !stroke.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))
        ) {
            return;
        }
        const points = normalize(stroke);
        if (!points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) {
            return;
        }
        const rim = puff ? noodle(points) : softOutline(points, .28);
        if (!rim) {
            return;
        }
        const volume = ClayVolume.fromOutline(normalize(rim));
        if (volume) {
            return new Creation(volume, { stroke, puff, edits: [] });
        }
    }

    static restore(data: Drawing) {
        if (!data || typeof data.puff !== 'boolean' || !Array.isArray(data.edits) || data.edits.length > 256) {
            return;
        }
        const friend = Creation.draw(data.stroke, data.puff);
        if (friend && data.edits.every((group) => friend.commit(group))) {
            return friend;
        }
    }

    get record(): Drawing {
        return { ...this.source, edits: this.source.edits.slice() };
    }

    get ink() {
        return pigment(this.source.edits);
    }
    front(x: number, y: number) {
        for (let i = 30; i >= -30; i--) {
            const p = { x, y, z: i / 16 };
            if (this.volume.sample(p) >= 0) {
                return p;
            }
        }
    }

    wings() {
        return wings(this.volume);
    }
    get canFly() {
        return canFly(this.volume, this.source.edits);
    }
    preview(group: Edit[]) {
        if (!Array.isArray(group) || !group.length || group.length > 2 || !group.every(validEdit)) {
            return;
        }
        const next = new ClayVolume(this.volume);
        for (const edit of group) {
            if (edit.kind !== 'paint' && !next[edit.kind](edit.from, edit.to)) {
                return;
            }
        }
        return next;
    }

    commit(group: Edit[]) {
        if (this.source.edits.length >= 256) {
            return false;
        }
        const next = this.preview(group);
        if (!next) {
            return false;
        }
        this.history.push(this.volume);
        if (this.history.length > 16) {
            this.history.shift();
        }
        this.volume = next;
        this.source.edits.push(group);
        return true;
    }

    undo() {
        const previous = this.history.pop();
        if (!previous) {
            return false;
        }
        this.volume = previous;
        this.source.edits.pop();
        return true;
    }

    get canUndo() {
        return this.history.length > 0;
    }
}
