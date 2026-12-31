import type { Point3 } from '../../creature/clay.ts';
import type { Creation, Edit } from '../creation.ts';

export interface Idea {
    name: string;
    edits: Edit[];
}

function reflect(p: Point3) {
    return { ...p, x: -p.x };
}

function partner(body: Creation, last: Edit): Idea | undefined {
    if (last.kind === 'pull' && Math.abs(last.to.x) > .24) {
        const to = reflect(last.to);
        const from = body.volume.contact(reflect(last.from));
        if (from && !body.volume.contact(to)) {
            return {
                name: Math.abs(to.x) > 1.18 ? 'another wing' : 'another ear',
                edits: [{ kind: 'pull', from, to }]
            };
        }
    }
    if (last.kind !== 'paint' || !last.points.every((p) => p.x * last.points[0].x > .01)) {
        return;
    }
    const ink = body.ink;
    const points: Point3[] = [];
    for (const point of last.points) {
        const mirrored = body.front(-point.x, point.y);
        if (mirrored && !ink.some((p) => p.distanceToSquared(mirrored) < .01)) {
            points.push(mirrored);
        }
    }
    if (points.length) {
        return { name: 'matching paint', edits: [{ kind: 'paint', points }] };
    }
}

export function idea(body: Creation): Idea {
    const group = body.record.edits.at(-1);
    if (group?.length === 1) {
        const pair = partner(body, group[0]);
        if (pair) {
            return pair;
        }
    }
    if (!body.canFly) {
        return { name: 'wings', edits: body.wings() };
    }
    const ink = body.ink;
    const points: Point3[] = [];
    for (const x of [-.52, 0, .52]) {
        const point = body.front(x, .45);
        if (point && !ink.some((p) => p.distanceToSquared(point) < .025)) {
            points.push(point);
        }
    }
    if (points.length) {
        return { name: 'spots', edits: [{ kind: 'paint', points }] };
    }
    for (const x of [.32, -.32, 0]) {
        const to = { x, y: 1.52, z: 0 };
        if (body.volume.contact(to)) {
            continue;
        }
        for (let y = 1; y > -.9; y -= .0625) {
            const from = body.front(x, y);
            if (from) {
                return { name: 'ear', edits: [{ kind: 'pull', from, to }] };
            }
        }
    }
    return { name: 'spots', edits: [] };
}
