import { BufferAttribute } from 'three';

import { adjacentCell, AREA } from '../drawing/extrusion.ts';

export function silhouetteEdges(faces: readonly number[], grid: Uint8Array, normals: readonly number[] | undefined) {
    const edges = new Uint8Array(faces.length * 4);
    for (const [index, address] of faces.entries()) {
        const pixel = Math.floor(address / 6) % AREA;
        const face = address % 6;
        const start = index * 4;
        if (face < 4) {
            if (!grid[adjacentCell(pixel, face)]) {
                edges.fill(1, start, start + 4);
            }
            continue;
        }
        // Front and back have opposite horizontal texture axes.
        const first = !grid[adjacentCell(pixel, face === 4 ? 1 : 0)];
        const last = !grid[adjacentCell(pixel, face === 4 ? 0 : 1)];
        const top = !grid[adjacentCell(pixel, 2)];
        const bottom = !grid[adjacentCell(pixel, 3)];
        edges[start] = Number(first || bottom);
        edges[start + 1] = Number(last || bottom);
        edges[start + 2] = Number(last || top);
        edges[start + 3] = Number(first || top);
    }
    if (normals) {
        // Keep one byte per vertex. Taper the rim toward the front plane,
        // where binary edge highlights would expose individual stair steps.
        for (let i = 0; i < edges.length; i++) {
            const z = normals[i * 3 + 2];
            edges[i] *= Math.round(95 + 60 * (1 - z * z) ** 2);
        }
        return new BufferAttribute(edges, 1, true);
    }
    return new BufferAttribute(edges, 1);
}
