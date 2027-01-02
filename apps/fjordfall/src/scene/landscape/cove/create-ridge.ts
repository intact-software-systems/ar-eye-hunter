import * as THREE from 'three';

export interface Summit {
    readonly height: number;
    readonly radius: number;
}

export function createRidge(summits: readonly Summit[], rock: number, snow: number): THREE.Mesh {
    const profile = roundCorners(roundCorners(summits));
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const stone = new THREE.Color(rock);
    const ice = new THREE.Color(snow);
    for (const [i, { height, radius }] of profile.entries()) {
        const angle = i * Math.PI * 2 / profile.length;
        const x = Math.cos(angle);
        const z = Math.sin(angle);
        const snowline = height - 1 - Math.max(0, height - 28) * .43;
        const cap = stone.clone().lerp(ice, THREE.MathUtils.smoothstep(height, 27, 34));
        // Coincident snowline vertices keep a sharp colour boundary without overlapping surfaces.
        positions.push(x * (radius - 12), -5, z * (radius - 12) - 10);
        const edgeX = x * (radius - 3);
        const edgeZ = z * (radius - 3) - 10;
        positions.push(edgeX, snowline, edgeZ, edgeX, snowline, edgeZ);
        positions.push(x * radius, height, z * radius - 10);
        colors.push(...stone, ...stone, ...cap, ...ice.clone().lerp(cap, .8));
        for (const band of [0, 2]) {
            const a = i * 4 + band;
            const b = (i + 1) % profile.length * 4 + band;
            indices.push(a, b, a + 1, a + 1, b, b + 1);
        }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true }));
}

function roundCorners(summits: readonly Summit[]): Summit[] {
    const rounded: Summit[] = [];
    for (const [i, summit] of summits.entries()) {
        const next = summits[(i + 1) % summits.length];
        for (const fraction of [.25, .75]) {
            rounded.push({
                height: THREE.MathUtils.lerp(summit.height, next.height, fraction),
                radius: THREE.MathUtils.lerp(summit.radius, next.radius, fraction)
            });
        }
    }
    return rounded;
}
