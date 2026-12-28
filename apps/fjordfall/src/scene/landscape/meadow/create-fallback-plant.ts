import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { Plant } from './compute-meadow.ts';

export function createFallbackPlant(kind: Plant) {
    const parts: THREE.BufferGeometry[] = [];
    function add(shape: THREE.BufferGeometry, colour: number) {
        const { r, g, b } = new THREE.Color(colour);
        const colors = [];
        for (let i = 0; i < shape.getAttribute('position').count; i++) {
            colors.push(r, g, b);
        }
        shape.deleteAttribute('uv');
        shape.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        parts.push(shape);
    }
    if (kind === 'Pine') {
        add(new THREE.CylinderGeometry(.12, .15, 1, 5).translate(0, .5, 0), 0x874e2e);
        for (let i = 0; i < 3; i++) {
            add(
                new THREE.ConeGeometry(.75 - .14 * i, 1.1, 6).translate(0, 1.05 + .5 * i, 0),
                i === 2 ? 0x52904e : 0x226d47
            );
        }
    }
    else if (kind === 'Leaf') {
        add(new THREE.SphereGeometry(.08, 5, 3).scale(1.4, .3, .8), 0xffbe42);
    }
    else {
        for (let i = -2; i <= 2; i++) {
            add(
                new THREE.ConeGeometry(.052, .37, 3).translate(0, .185, 0).rotateZ(.28 * i).rotateY(i * .75),
                i % 2 ? 0x78a12f : 0x548f34
            );
        }
        if (kind === 'Flowers' || kind === 'Reeds') {
            const height = kind === 'Flowers' ? .46 : .79;
            add(new THREE.CylinderGeometry(.014, .022, height, 4).translate(0, height / 2, 0), 0x6c9339);
            if (kind === 'Flowers') {
                add(new THREE.SphereGeometry(.127, 6, 3).scale(1, .46, 1).translate(0, height, 0), 0xffd645);
            }
            else {
                add(new THREE.CylinderGeometry(.04, .04, .18, 5).translate(0, height, 0), 0xb9642a);
            }
        }
    }
    return mergeGeometries(parts);
}
