import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

interface Contour {
    readonly radius: number;
    readonly y: number;
    readonly colour: number;
}

const circle = 2 * Math.PI;

export function scenery(): THREE.Group {
    const clay = [createBeach(), createMeadow()];
    const shadows: THREE.BufferGeometry[] = [];

    for (
        const [x, z, height] of [
            [-2.38, -4.24, 1.69],
            [-3.6, -3.43, 2.76],
            [-4.42, -2.06, 1.98],
            [2.93, -3.95, 2.22],
            [4.14, -2.74, 2.73],
            [4.69, -1.12, 1.39]
        ]
    ) {
        clay.push(...createPine(x, z, height));
        shadows.push(createShadow(x * 0.988, z * 0.988, 0.65));
        shadows.push(createShadow(x, z, 0.28));
    }
    for (const [x, z, size] of [[-4.68, -0.6, 1], [-4.56, -0.2, 0.65], [2.01, -4.04, 0.8]]) {
        clay.push(...createMushroom(x, z, size));
        shadows.push(createShadow(x, z, 0.33 * size));
    }

    for (const [x, z, radius] of [[-4.29, 1.94, 0.28], [-4.12, 2.28, 0.16], [4.31, 1.75, 0.31], [4.43, 1.36, 0.18]]) {
        clay.push(createOval(0x879aaa, [radius, radius * 0.83, radius], [x, 0, z]));
        shadows.push(createShadow(x, z, radius * 1.6));
    }
    clay.push(...createGarden(), ...createTideLine(), ...createGroundCover());
    const island = new THREE.Group();
    island.add(
        new THREE.Mesh(mergeGeometries(clay), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.91 })),
        new THREE.Mesh(
            mergeGeometries(shadows),
            new THREE.MeshBasicMaterial({
                vertexColors: true,
                transparent: true,
                depthWrite: false
            })
        )
    );
    return island;
}

function createBeach(): THREE.BufferGeometry {
    return createSurface('shore', 192, [
        { radius: 0, y: 0, colour: 0xffe4ad },
        { radius: 4.65, y: 0, colour: 0xffda98 },
        { radius: 4.87, y: -0.035, colour: 0xffda98 },
        { radius: 4.98, y: -0.13, colour: 0xf2b171 },
        { radius: 5.02, y: -0.21, colour: 0xd99262 },
        { radius: 5.03, y: -0.21, colour: 0xffffe9 },
        { radius: 5.16, y: -0.213, colour: 0xf9fff8 },
        { radius: 5.17, y: -0.214, colour: 0xb1f4df },
        { radius: 5.4, y: -0.217, colour: 0x79e5d7 },
        { radius: 5.41, y: -0.218, colour: 0x61dacf },
        { radius: 5.65, y: -0.225, colour: 0x44cbd2 }
    ]);
}

function createMeadow(): THREE.BufferGeometry {
    return createSurface('grass', 128, [
        { radius: 0, y: 0.006, colour: 0xc5ea87 },
        { radius: 3.5, y: 0.006, colour: 0xaedf66 },
        { radius: 4.28, y: 0.006, colour: 0x99d454 },
        { radius: 4.41, y: 0.005, colour: 0xbfe970 },
        { radius: 4.47, y: -0.01, colour: 0xe0ee89 }
    ]);
}

function createPine(x: number, z: number, height: number): THREE.BufferGeometry[] {
    const trunk = createOval(0x9c573d, [0.16, 0.42, 0.16], [x, 0.2, z]);
    const pine = [trunk];
    const tiers = [
        { bottom: 0.2, top: 0.65, size: 1, colour: 0x148775 },
        { bottom: 0.38, top: 0.81, size: 0.82, colour: 0x1eb590 },
        { bottom: 0.58, top: 1, size: 0.62, colour: 0x58d697 }
    ];
    for (const { bottom, top, size, colour } of tiers) {
        const tier = createSurface('needles', 42, [
            { radius: 0, y: 1, colour },
            { radius: 0.14, y: 0.96, colour },
            { radius: 0.29, y: 0.84, colour },
            { radius: 0.68, y: 0.45, colour },
            { radius: 0.95, y: 0.24, colour },
            { radius: 1, y: 0.13, colour },
            { radius: 0.96, y: 0.045, colour: 0x137862 },
            { radius: 0.82, y: 0, colour: 0x12585b },
            { radius: 0, y: 0.08, colour: 0x12585b }
        ]);
        const radius = size * (0.31 + 0.12 * height);
        tier.rotateY(x + bottom).scale(radius, height * (top - bottom), radius);
        pine.push(tier.translate(x, bottom * height, z));
    }
    return pine;
}

function createMushroom(x: number, z: number, size: number): THREE.BufferGeometry[] {
    const pieces = [
        createOval(0xfff2cb, [0.1, 0.2, 0.1], [0, 0.16, 0]),
        createOval(0xff4944, [0.24, 0.16, 0.24], [0, 0.33, 0]),
        createOval(0xfffbe2, [0.053, 0.027, 0.053], [0, 0.48, 0])
    ];
    for (let dot = 0; dot < 5; dot++) {
        const angle = dot * circle / 5;
        pieces.push(createOval(0xfffbe2, [0.043, 0.04, 0.043], [0.17 * Math.cos(angle), 0.43, 0.17 * Math.sin(angle)]));
    }
    return pieces.map((piece) => piece.scale(size, size, size).translate(x, 0, z));
}

function createGarden(): THREE.BufferGeometry[] {
    const plants: THREE.BufferGeometry[] = [];
    for (
        const [x, z, colour] of [
            [-2.8, -1.6, 0xfffaf2],
            [2.8, -1.6, 0xff7299],
            [-4.5, 0.58, 0xff7299],
            [-4.39, 1.18, 0xfffaf2],
            [-1.52, -4.25, 0xffde52],
            [-1.19, -4.38, 0xfffaf2],
            [1.39, -4.35, 0xff7299],
            [4.55, -0.36, 0xfffaf2],
            [4.52, 0.48, 0xffde52],
            [4.47, 0.87, 0xff7299]
        ]
    ) {
        for (const tilt of [-0.86, 0, 0.86]) {
            plants.push(createOval(0x4ebb4c, [0.074, 0.2, 0.074], [0, 0.13, 0]).rotateZ(tilt).translate(x, 0, z));
        }
        for (let petal = 0; petal < 5; petal++) {
            const angle = petal * circle / 5;
            const offset = Math.sin(angle) * 0.09;
            plants.push(
                createOval(colour, [0.078, 0.075, 0.073], [x + Math.cos(angle) * 0.09, 0.33 + offset, z - offset])
            );
        }
        plants.push(createOval(0xff9e21, [0.07, 0.07, 0.07], [x, 0.368, z + 0.045]));
    }
    return plants;
}

function createGroundCover(): THREE.BufferGeometry[] {
    const cover: THREE.BufferGeometry[] = [];
    for (const [x, z] of [[-4.52, -1.32], [-3.93, -2.59], [-2.86, -3.7], [2.45, -3.86], [3.48, -3], [4.35, -1.78]]) {
        cover.push(createOval(0x51b957, [0.26, 0.24, 0.23], [x, 0.05, z]));
        cover.push(createOval(0x8ed846, [0.18, 0.16, 0.17], [x + 0.18, 0.04, z + 0.16]));
    }
    for (
        const [x, z] of [[-3.15, 0.36], [-2.94, 1.4], [-2.62, -1.8], [-1.75, 1.67], [1.95, -2.63], [
            3.22,
            -1.07
        ], [2.58, 1.54]]
    ) {
        for (const angle of [-0.68, 0.61]) {
            cover.push(createOval(0x93ce54, [0.034, 0.004, 0.083], [0, 0.01, -0.06]).rotateY(angle).translate(x, 0, z));
        }
    }
    for (
        const [x, z] of [[-3.73, 2.11], [-2.1, 2.86], [-1.51, 4.07], [0.57, 3.76], [1.92, 3.21], [
            3.24,
            2.28
        ], [3.9, 1.16]]
    ) {
        cover.push(createOval(0xf5bd7e, [0.09, 0.005, 0.065], [x, 0, z]));
        cover.push(createOval(0xf5bd7e, [0.048, 0.005, 0.035], [x + 0.13, 0, z - 0.12]));
        cover.push(createOval(0xfff1cb, [0.06, 0.005, 0.048], [x + 0.18, 0, z + 0.067]));
    }
    return cover;
}

function createTideLine(): THREE.BufferGeometry[] {
    const beach: THREE.BufferGeometry[] = [];
    for (const [x, z, rotation] of [[-2.48, 3.76, 0.31], [1.31, 4.38, -0.68], [3.57, 2.9, 0.84]]) {
        for (let rib = -2; rib <= 2; rib++) {
            const colour = rib % 2 === 0 ? 0xff977d : 0xffc0a2;
            beach.push(
                createOval(colour, [0.055, 0.06, 0.16], [0, 0, 0.09]).rotateY(rotation + rib * 0.34).translate(x, 0, z)
            );
        }
    }
    for (let step = 0; step < 7; step++) {
        const x = 0.35 * Math.cos(step) - 0.58;
        const z = 2.05 + step * 0.38;
        beach.push(createOval(0xffedc6, [0.21, 0.009, 0.14], [x, 0, z]));
    }
    return beach;
}

function createSurface(
    kind: 'shore' | 'grass' | 'needles',
    segments: number,
    profile: Contour[]
): THREE.BufferGeometry {
    const positions: number[] = [];
    const colours: number[] = [];
    const indices: number[] = [];
    for (const { radius, y, colour } of profile) {
        const start = positions.length / 3;
        const tint = new THREE.Color(colour);
        for (let i = 0; i < segments; i++) {
            const angle = i * circle / segments;
            const lobes = Math.cos(7 * angle);
            let distance = radius;
            let height = y;
            if (kind === 'shore') {
                distance += radius / 5 * (0.09 * lobes + 0.07 * Math.sin(11 * angle));
                distance += Math.min(1, radius, (5.65 - radius) * 1.6) * 0.32 * Math.max(0, -Math.sin(angle));
                if (radius >= 5.16) {
                    distance += 0.047 * Math.cos(31 * angle);
                }
            }
            else if (kind === 'grass') {
                distance *= 0.92 + 0.05 * lobes + 0.03 * Math.sin(13 * angle) - 0.36 * Math.max(0, Math.sin(angle));
            }
            else {
                distance *= 1 + 0.077 * lobes;
                height -= 0.064 * radius * lobes;
            }
            positions.push(distance * Math.cos(angle), height, distance * Math.sin(angle));
            colours.push(tint.r, tint.g, tint.b);
            if (start > 0) {
                const current = start + i;
                const next = start + (i + 1) % segments;
                indices.push(current - segments, next - segments, current, current, next - segments, next);
            }
        }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setIndex(indices);
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    geometry.computeVertexNormals();
    return geometry;
}

function createOval(colour: number, radii: THREE.Vector3Tuple, centre: THREE.Vector3Tuple): THREE.BufferGeometry {
    const oval = new THREE.SphereGeometry(1, 10, 7);
    oval.deleteAttribute('uv');
    const colours = new THREE.BufferAttribute(new Float32Array(oval.attributes.position.count * 3), 3);
    const tint = new THREE.Color(colour);
    for (let i = 0; i < colours.count; i++) {
        colours.setXYZ(i, tint.r, tint.g, tint.b);
    }
    oval.setAttribute('color', colours);
    return oval.scale(...radii).translate(...centre);
}

function createShadow(x: number, z: number, radius: number): THREE.BufferGeometry {
    const shadow = new THREE.CircleGeometry(radius, 20);
    const colours = new THREE.BufferAttribute(new Float32Array(shadow.attributes.position.count * 4), 4);
    colours.setXYZW(0, 0.026, 0.09, 0.079, 0.47);
    shadow.setAttribute('color', colours);
    return shadow.rotateX(-Math.PI / 2).translate(x, 0.01, z);
}
