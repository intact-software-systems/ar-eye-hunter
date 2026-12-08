import * as THREE from 'three';

import { DRAWBRIDGE } from './challenges/drawbridge-physics.ts';
import { bar, disc, plank } from './wooden-pieces.js';

function buildBridge(scene) {
    const bridge = new THREE.Group();
    const { shortArm, longArm, deckHalfHeight, peg, pivot } = DRAWBRIDGE;
    bridge.position.set(pivot.x, pivot.y, 0);
    scene.add(bridge);
    bar(bridge, -shortArm, -deckHalfHeight, shortArm + longArm, deckHalfHeight * 2, '#994c34');
    bar(bridge, -shortArm, 0.07, shortArm + longArm, 0.07, '#e5b66b', 0.13);
    for (let x = -2.4; x < longArm; x += 0.52) {
        disc(bridge, x, -0.035, 0.033, '#d3a163', 0.16);
    }
    bar(bridge, peg.x - 0.09, 0, 0.18, peg.y, '#99683c', 0.02);
    disc(bridge, peg.x, peg.y, peg.radius, '#593f2e', 0.14);
    disc(bridge, peg.x, peg.y + 0.015, peg.radius * 0.78, '#efb958', 0.22);
    disc(bridge, 0, 0, 0.27, '#574435', 0.24);
    disc(bridge, 0, 0, 0.19, '#edb355', 0.31);
    bar(bridge, -0.09, -0.022, 0.18, 0.044, '#84673c', 0.38);
    return bridge;
}

function buildBoat(scene) {
    const boat = new THREE.Group();
    scene.add(boat);
    boat.position.set(DRAWBRIDGE.boatStart.x, DRAWBRIDGE.boatStart.y, 0.2);
    plank(boat, [[-1.05, 0.15], [-0.75, -0.32], [0.77, -0.32], [1, 0.15]], '#263f49');
    bar(boat, -0.99, 0.08, 1.95, 0.09, '#dc7955', 0.11);
    bar(boat, -0.58, 0.16, 1.16, 0.74, '#ecad43', 0);
    bar(boat, -0.63, 0.85, 1.25, 0.085, '#f6dec0', 0.13);
    for (const x of [-0.46, -0.14, 0.18]) {
        bar(boat, x, 0.46, 0.22, 0.26, '#365762', 0.15);
    }
    bar(boat, -0.39, 0.92, 0.28, 0.4, '#393e3e', 0);
    bar(boat, -0.39, 1.09, 0.28, 0.09, '#ba6043', 0.12);
    for (const x of [-0.6, 0.6]) {
        disc(boat, x, -0.01, 0.105, '#202d34', 0.2);
        disc(boat, x, -0.01, 0.045, '#cda979', 0.25);
    }
    return boat;
}

export function buildDrawbridge(pier) {
    for (const x of [4.65, 5.55]) {
        bar(pier, x, 0.9, 0.21, 2.22, '#865338', -0.3);
        bar(pier, x + 0.12, 0.9, 0.045, 2.1, '#ae8157', -0.18);
    }
    plank(pier, [[4.72, 1.15], [4.8, 1.02], [5.69, 2.74], [5.61, 2.88]], '#a06940', -0.12);
    bar(pier, 4.43, 2.94, 1.52, 0.24, '#bc8e62', -0.1);
    plank(pier, [[4.83, 3.1], [5.12, 3.59], [5.3, 3.59], [5.58, 3.1]], '#a57a47', -0.12);
    bar(pier, DRAWBRIDGE.berthX, 1.63, 0.045, 0.57, '#485653', -0.6);
    plank(pier, [[7.53, 1.65], [7.62, 1.5], [7.95, 1.5], [8.02, 1.65], [7.84, 1.77], [7.68, 1.77]], '#d15d41', -0.6);
    return new Map([['bridge', buildBridge(pier)], ['boat', buildBoat(pier)]]);
}
