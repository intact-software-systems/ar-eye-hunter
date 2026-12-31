import * as THREE from 'three';

import { createShoreModel } from './create-shore-model.ts';

export interface Spot {
    readonly x: number;
    readonly z: number;
}

interface Edge {
    readonly start: Spot;
    readonly end: Spot;
}

export class Shore {
    readonly rim: Spot[];
    readonly center: Spot;
    private readonly edges: Edge[];

    private constructor(rim: Spot[], center: Spot, edges: Edge[]) {
        this.rim = rim;
        this.center = center;
        this.edges = edges;
    }

    static draw(points: readonly Spot[]): Shore | undefined {
        const rim: Spot[] = [];
        for (const { x, z } of points) {
            if (!Number.isFinite(x) || !Number.isFinite(z)) {
                return undefined;
            }
            const point = { x: THREE.MathUtils.clamp(x, -5, 5), z: THREE.MathUtils.clamp(z, -4.5, 2.7) };
            const last = rim.at(-1);
            if (!last || Math.hypot(last.x - point.x, last.z - point.z) >= 0.11) {
                rim.push(point);
            }
        }
        while (
            rim.length >= 3 && Math.hypot(rim[0].x - rim[rim.length - 1].x, rim[0].z - rim[rim.length - 1].z) < 0.11
        ) {
            rim.pop();
        }
        if (rim.length < 3 || rim.length > 512) {
            return undefined;
        }
        const area = THREE.ShapeUtils.area(rim.map((point) => new THREE.Vector2(point.x, point.z)));
        if (Math.abs(area) < 0.8) {
            return undefined;
        }
        if (area < 0) {
            rim.reverse();
        }

        const edges = rim.map((start, index) => ({ start, end: rim[(index + 1) % rim.length] }));
        if (crossesItself(edges)) {
            return undefined;
        }
        const center = computeClearing(edges);
        return center && new Shore(rim, center, edges);
    }

    contains(point: Spot): boolean {
        return inside(this.edges, point);
    }

    model(): THREE.Group {
        return createShoreModel(this);
    }
}

function crossesItself(edges: Edge[]): boolean {
    for (const [index, edge] of edges.entries()) {
        const limit = index === 0 ? edges.length - 1 : edges.length;
        for (let other = index + 2; other < limit; other++) {
            const candidate = edges[other];
            if (straddles(edge, candidate) && straddles(candidate, edge)) {
                return true;
            }
        }
    }
    return false;
}

function straddles(edge: Edge, candidate: Edge): boolean {
    const a = side(edge, candidate.start);
    const b = side(edge, candidate.end);
    if (a === 0 && b === 0) {
        return distanceSquared(edge, candidate.start) === 0 || distanceSquared(edge, candidate.end) === 0 ||
            distanceSquared(candidate, edge.start) === 0 || distanceSquared(candidate, edge.end) === 0;
    }
    return a * b <= 0;
}

function side({ start, end }: Edge, point: Spot): number {
    return (end.x - start.x) * (point.z - start.z) - (end.z - start.z) * (point.x - start.x);
}

function inside(edges: Edge[], point: Spot): boolean {
    let onLand = false;
    for (const { start, end } of edges) {
        if ((start.z > point.z) === (end.z > point.z)) {
            continue;
        }
        const x = start.x + (point.z - start.z) * (end.x - start.x) / (end.z - start.z);
        if (x > point.x) {
            onLand = !onLand;
        }
    }
    return onLand;
}

function computeClearing(edges: Edge[]): Spot | undefined {
    let center: Spot | undefined;
    let best = -Infinity;
    for (let x = -5; x <= 5; x += 0.25) {
        for (let z = -4.5; z <= 2.7; z += 0.25) {
            const point = { x, z };
            if (!inside(edges, point)) {
                continue;
            }
            let clearance = Infinity;
            for (const edge of edges) {
                clearance = Math.min(clearance, distanceSquared(edge, point));
            }
            const score = Math.min(1.2, Math.sqrt(clearance)) - 0.09 * Math.hypot(x, z);
            if (clearance >= 0.09 && score > best) {
                best = score;
                center = point;
            }
        }
    }
    return center;
}

function distanceSquared({ start, end }: Edge, point: Spot): number {
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const fraction = THREE.MathUtils.clamp(
        ((point.x - start.x) * dx + (point.z - start.z) * dz) / (dx * dx + dz * dz),
        0,
        1
    );
    return (point.x - start.x - fraction * dx) ** 2 + (point.z - start.z - fraction * dz) ** 2;
}
