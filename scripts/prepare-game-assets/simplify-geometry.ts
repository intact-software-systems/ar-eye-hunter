import type { Document } from '@gltf-transform/core';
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

            const [simplified] = MeshoptSimplifier.simplifyWithAttributes(
                new Uint32Array(source),
                positions,
                3,
                new Float32Array(),
                0,
                [],
                computeExtremaLocks(positions),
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
