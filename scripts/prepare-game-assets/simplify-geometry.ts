import type { Document, Primitive } from '@gltf-transform/core';
import { compactPrimitive, weldPrimitive } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

export interface GeometryTarget {
    readonly ratio: number;
    readonly error: number;
}

export async function simplifyGeometry(document: Document, target: GeometryTarget) {
    await MeshoptSimplifier.ready;
    for (const mesh of document.getRoot().listMeshes()) {
        for (const primitive of mesh.listPrimitives()) {
            weldPrimitive(primitive);
            const positions = primitive.getAttribute('POSITION')?.getArray();
            const indices = primitive.getIndices();
            const source = indices?.getArray();
            if (!(positions instanceof Float32Array) || !indices || !source) {
                throw new Error('Expected welded core glTF triangles with float positions');
            }

            const triangles = new Uint32Array(source);
            const [simplified] = MeshoptSimplifier.simplifyWithAttributes(
                triangles,
                positions,
                3,
                new Float32Array(),
                0,
                [],
                computeVertexLocks(positions, triangles, primitive),
                Math.max(1, Math.floor(source.length / 3 * target.ratio)) * 3,
                target.error,
                ['Permissive', 'PreserveFolds']
            );
            if (simplified.length && simplified.length < source.length) {
                indices.setArray(Uint32Array.from(simplified));
                compactPrimitive(primitive);
            }
        }
    }
}

function computeVertexLocks(positions: Float32Array, triangles: Uint32Array, primitive: Primitive): Uint8Array {
    const locks = computeExtremaLocks(positions);
    const sharedPosition = MeshoptSimplifier.generatePositionRemap(positions, 3);

    // Textured surfaces use the atlas bands below. Without a base map, the paint itself defines the pattern.
    const paint = primitive.getAttribute('COLOR_0');
    if (paint && !primitive.getMaterial()?.getBaseColorTexture()) {
        for (const [index, representative] of sharedPosition.entries()) {
            if (index === representative || locks[representative]) {
                continue;
            }
            const reference = paint.getElement(representative, []);
            if (paint.getElement(index, []).some((value, channel) => value !== reference[channel])) {
                locks[representative] = 1;
            }
        }
    }

    const textureSets = primitive.listSemantics().filter((semantic) => semantic.startsWith('TEXCOORD_'));
    for (const semantic of textureSets) {
        const uv = primitive.getAttribute(semantic)?.getArray();
        if (!uv) {
            continue;
        }
        for (const axis of [0, 1]) {
            const coordinates = Float32Array.from(sharedPosition, (_, index) => uv[index * 2 + axis]);
            const bands = computeTextureBands(coordinates, triangles);
            for (const [index, representative] of sharedPosition.entries()) {
                if (bands[index] !== bands[representative]) {
                    locks[representative] = 1;
                }
            }
        }
    }
    return Uint8Array.from(sharedPosition, (representative) => locks[representative]);
}

// A gap between projected triangles separates atlas bands, even on a continuous surface.
function computeTextureBands(coordinates: Float32Array, triangles: Uint32Array): Uint32Array {
    const intervals = [];
    for (let i = 0; i < triangles.length; i += 3) {
        const a = coordinates[triangles[i]];
        const b = coordinates[triangles[i + 1]];
        const c = coordinates[triangles[i + 2]];
        intervals.push({ index: i, min: Math.min(a, b, c), max: Math.max(a, b, c) });
    }
    const bands = new Uint32Array(coordinates.length);
    let end = -Infinity;
    let band = 0;
    for (const { index, min, max } of intervals.sort((a, b) => a.min - b.min)) {
        if (min > end) {
            band++;
        }
        end = Math.max(end, max);
        for (let corner = index; corner < index + 3; corner++) {
            bands[triangles[corner]] = band;
        }
    }
    return bands;
}

// Keep every vertex on each extreme plane, including split vertices along UV seams.
function computeExtremaLocks(positions: Float32Array): Uint8Array {
    const locks = new Uint8Array(positions.length / 3);
    for (let axis = 0; axis < 3; axis++) {
        let low = Infinity;
        let high = -Infinity;
        for (let i = axis; i < positions.length; i += 3) {
            low = Math.min(low, positions[i]);
            high = Math.max(high, positions[i]);
        }
        for (let i = axis; i < positions.length; i += 3) {
            if (positions[i] === low || positions[i] === high) {
                locks[Math.floor(i / 3)] = 1;
            }
        }
    }
    return locks;
}
