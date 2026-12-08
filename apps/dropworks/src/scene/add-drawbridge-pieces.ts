import * as THREE from 'three';

import { DRAWBRIDGE } from '../challenges/drawbridge-physics.ts';
import {
    addBar,
    addDisc,
    addPlank
} from './wooden-pieces.ts';

/** Draws the pier and returns the bridge and boat groups keyed by their physics prop names. */
export function addDrawbridgePieces(pier: THREE.Object3D): Map<string, THREE.Group> {
    for (const x of [4.65, 5.55]) {
        addBar(pier, { x, y: 0.9, width: 0.21, height: 2.22, color: '#865338', z: -0.3 });
        addBar(pier, { x: x + 0.12, y: 0.9, width: 0.045, height: 2.1, color: '#ae8157', z: -0.18 });
    }
    addPlank(pier, { points: [[4.72, 1.15], [4.8, 1.02], [5.69, 2.74], [5.61, 2.88]], color: '#a06940', z: -0.12 });
    addBar(pier, { x: 4.43, y: 2.94, width: 1.52, height: 0.24, color: '#bc8e62', z: -0.1 });
    addPlank(pier, { points: [[4.83, 3.1], [5.12, 3.59], [5.3, 3.59], [5.58, 3.1]], color: '#a57a47', z: -0.12 });
    addBar(pier, { x: DRAWBRIDGE.berthX, y: 1.63, width: 0.045, height: 0.57, color: '#485653', z: -0.6 });
    addPlank(pier, {
        points: [[7.53, 1.65], [7.62, 1.5], [7.95, 1.5], [8.02, 1.65], [7.84, 1.77], [7.68, 1.77]],
        color: '#d15d41',
        z: -0.6
    });
    return new Map([['bridge', addBridge(pier)], ['boat', addBoat(pier)]]);
}

function addBridge(pier: THREE.Object3D): THREE.Group {
    const bridge = new THREE.Group();
    const { shortArm, longArm, deckHalfHeight, peg, pivot } = DRAWBRIDGE;
    bridge.position.set(pivot.x, pivot.y, 0);
    pier.add(bridge);
    const length = shortArm + longArm;
    addBar(bridge, {
        x: -shortArm,
        y: -deckHalfHeight,
        width: length,
        height: deckHalfHeight * 2,
        color: '#994c34',
        z: 0
    });
    addBar(bridge, { x: -shortArm, y: 0.07, width: length, height: 0.07, color: '#e5b66b', z: 0.13 });
    for (let x = -2.4; x < longArm; x += 0.52) {
        addDisc(bridge, { x, y: -0.035, radius: 0.033, color: '#d3a163', z: 0.16 });
    }
    addBar(bridge, { x: peg.x - 0.09, y: 0, width: 0.18, height: peg.y, color: '#99683c', z: 0.02 });
    addDisc(bridge, { x: peg.x, y: peg.y, radius: peg.radius, color: '#593f2e', z: 0.14 });
    addDisc(bridge, { x: peg.x, y: peg.y + 0.015, radius: peg.radius * 0.78, color: '#efb958', z: 0.22 });
    addDisc(bridge, { x: 0, y: 0, radius: 0.27, color: '#574435', z: 0.24 });
    addDisc(bridge, { x: 0, y: 0, radius: 0.19, color: '#edb355', z: 0.31 });
    addBar(bridge, { x: -0.09, y: -0.022, width: 0.18, height: 0.044, color: '#84673c', z: 0.38 });
    return bridge;
}

function addBoat(pier: THREE.Object3D): THREE.Group {
    const boat = new THREE.Group();
    pier.add(boat);
    boat.position.set(DRAWBRIDGE.boatStart.x, DRAWBRIDGE.boatStart.y, 0.2);
    addPlank(boat, { points: [[-1.05, 0.15], [-0.75, -0.32], [0.77, -0.32], [1, 0.15]], color: '#263f49', z: 0 });
    addBar(boat, { x: -0.99, y: 0.08, width: 1.95, height: 0.09, color: '#dc7955', z: 0.11 });
    addBar(boat, { x: -0.58, y: 0.16, width: 1.16, height: 0.74, color: '#ecad43', z: 0 });
    addBar(boat, { x: -0.63, y: 0.85, width: 1.25, height: 0.085, color: '#f6dec0', z: 0.13 });
    for (const x of [-0.46, -0.14, 0.18]) {
        addBar(boat, { x, y: 0.46, width: 0.22, height: 0.26, color: '#365762', z: 0.15 });
    }
    addBar(boat, { x: -0.39, y: 0.92, width: 0.28, height: 0.4, color: '#393e3e', z: 0 });
    addBar(boat, { x: -0.39, y: 1.09, width: 0.28, height: 0.09, color: '#ba6043', z: 0.12 });
    for (const x of [-0.6, 0.6]) {
        addDisc(boat, { x, y: -0.01, radius: 0.105, color: '#202d34', z: 0.2 });
        addDisc(boat, { x, y: -0.01, radius: 0.045, color: '#cda979', z: 0.25 });
    }
    return boat;
}
