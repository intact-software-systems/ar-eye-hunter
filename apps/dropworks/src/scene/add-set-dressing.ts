import type * as THREE from 'three';

import {
    addBar,
    addDisc,
    addPlank
} from './wooden-pieces.ts';

/** Draws the fixed scenery behind a hand-made challenge; other boards have none. */
export function addSetDressing(stage: THREE.Object3D, key: string): void {
    if (key === 'coaster') {
        for (const [x, height] of [[0.75, 7.12], [2.5, 5.98], [4.45, 4.34], [9.1, 3.15], [10.65, 2.31], [12, 2.54]]) {
            addBar(stage, { x, y: 0, width: 0.13, height, color: '#9c7457', z: -0.4 });
            addPlank(stage, {
                points: [[x, height - 0.82], [x + 0.53, height - 0.29], [x + 0.53, height - 0.46], [x, height - 1]],
                color: '#bb9170', z: -0.35
            });
        }
    }
    else if (key === 'mail') {
        // A roadside letterbox marks the delivery bank behind the moving van.
        addBar(stage, { x: 11.21, y: 3.4, width: 0.12, height: 0.92, color: '#79583d', z: -0.35 });
        addBar(stage, { x: 10.96, y: 4.22, width: 0.65, height: 0.42, color: '#b84837', z: -0.27 });
        addBar(stage, { x: 11.08, y: 4.48, width: 0.35, height: 0.055, color: '#493f39', z: -0.15 });
    }
    else if (key === 'pottery') {
        addPotterySet(stage);
    }
    else if (key === 'breakfast') {
        addBreakfastSet(stage);
    }
    else if (key === 'train') {
        addTrainSet(stage);
    }
}

function addPotterySet(stage: THREE.Object3D): void {
    addBar(stage, { x: 6.27, y: 2.2, width: 0.77, height: 3.27, color: '#89573b', z: -0.38 });
    addBar(stage, { x: 6.36, y: 2.32, width: 0.58, height: 3.03, color: '#9eced0', z: -0.24 });
    addBar(stage, { x: 6.32, y: 3.72, width: 0.66, height: 0.09, color: '#b67f4c', z: -0.12 });
    addDisc(stage, { x: 6.65, y: 5.35, radius: 0.19, color: '#ba974e', z: 0.32 });
    for (const x of [8.1, 12]) {
        addPlank(stage, { points: [[x, 1.61], [x + 0.55, 1.61], [x, 1.1]], color: '#ae7953', z: -0.15 });
    }
}

function addBreakfastSet(stage: THREE.Object3D): void {
    addBar(stage, { x: 8.8, y: 0.63, width: 4.8, height: 0.35, color: '#698881', z: -0.3 });
    addBar(stage, { x: 9.83, y: 0.98, width: 2.5, height: 0.1, color: '#ba5c35', z: -0.2 });
    addPlank(stage, {
        points: [[9.49, 1.72], [9.75, 1.08], [10.03, 0.98], [12.15, 0.98], [12.45, 1.08], [12.72, 1.72]],
        color: '#424846',
        z: -0.17
    });
    addBar(stage, { x: 9.49, y: 1.7, width: 3.23, height: 0.07, color: '#ab9f82', z: -0.09 });
    addPlank(stage, {
        points: [[12.58, 1.47], [14.08, 1.62], [14.24, 1.73], [14.12, 1.85], [12.58, 1.68]],
        color: '#604631',
        z: -0.1
    });
    addDisc(stage, { x: 14.04, y: 1.73, radius: 0.045, color: '#bf9b6b', z: 0.03 });
}

function addTrainSet(stage: THREE.Object3D): void {
    for (const x of [1.48, 5.6, 9.9]) {
        addPlank(stage, { points: [[x, 3.79], [x + 0.46, 3.79], [x, 3.36]], color: '#a37744', z: -0.13 });
    }
    addBar(stage, { x: 9.34, y: 5.28, width: 0.42, height: 0.91, color: '#835f39', z: -0.18 });
}
