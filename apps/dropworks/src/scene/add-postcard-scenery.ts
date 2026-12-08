import type * as THREE from 'three';

import type { PostcardLayout } from '../challenges/postcard-layout.ts';
import {
    addBar,
    addDisc,
    addPlank
} from './wooden-pieces.ts';

// Scenery sits behind the fixtures. The striped beacon marker is a height
// reference, so a player can pass straight through it from either direction.
export function addPostcardScenery(stage: THREE.Object3D, layout: PostcardLayout): void {
    if (layout.scene === 'orchard') {
        addOrchardScenery(stage, layout);
    }
    else if (layout.scene === 'belfry') {
        addBelfryScenery(stage, layout);
    }
    else {
        addBeaconScenery(stage, layout);
    }
}

function addOrchardScenery(stage: THREE.Object3D, layout: PostcardLayout): void {
    const lift = layout.lift;
    for (let i = 0; i < 7; i++) {
        const at = 1 + i * 2.45;
        const height = 1.35 + (i % 3) * 0.3;
        addBar(stage, { x: at - 0.09, y: 0, width: 0.18, height, color: '#a99468', z: -1.6 });
        addDisc(stage, { x: at, y: height, radius: 0.84, color: '#93ae76', z: -1.4 });
    }
    const trunk = toPostcardX(layout, -3.7);
    addPlank(stage, {
        points: [[trunk - 0.4, 0], [trunk + 0.3, 0], [trunk + 0.15, 4.3 + lift], [trunk - 0.12, 5.5 + lift]],
        color: '#946944',
        z: -0.8
    });
    for (const [offset, y, radius] of [[-4.4, 6.25, 1.0], [-3.65, 6.85, 1.22], [-2.65, 6.95, 0.88]]) {
        addDisc(stage, { x: toPostcardX(layout, offset), y: y + lift, radius, color: '#688a50', z: -0.72 });
    }
    for (const [offset, y] of [[-4.5, 6.3], [-3.85, 6.7], [-3.2, 7.1]]) {
        addDisc(stage, { x: toPostcardX(layout, offset), y: y + lift, radius: 0.12, color: '#b76848', z: -0.57 });
    }
}

function addBelfryScenery(stage: THREE.Object3D, layout: PostcardLayout): void {
    const center = layout.center;
    for (let i = 0; i < 8; i++) {
        const at = i * 2.3 - 0.4;
        const height = 1.1 + i % 3 * 0.5;
        addBar(stage, { x: at, y: 0, width: 2, height, color: '#b29ca0', z: -1.4 });
        addPlank(stage, {
            points: [[at - 0.2, height], [at + 1, height + 0.76], [at + 2.2, height]],
            color: '#927e8a',
            z: -1.25
        });
        addBar(stage, { x: at + 0.85, y: height * 0.32, width: 0.32, height: 0.47, color: '#efc98a', z: -1.15 });
    }
    const top = 6.32 + layout.lift;
    for (const offset of [-2.15, 2.15]) {
        addBar(stage, { x: center + offset - 0.11, y: 0, width: 0.22, height: top, color: '#a48971', z: -0.8 });
    }
    addPlank(stage, {
        points: [[center - 2.6, top], [center, top + 1.18], [center + 2.6, top]],
        color: '#815f65',
        z: -0.7
    });
    addBar(stage, { x: center - 0.08, y: top - 0.84, width: 0.16, height: 0.84, color: '#856c57', z: -0.45 });
}

function addBeaconScenery(stage: THREE.Object3D, layout: PostcardLayout): void {
    for (let i = 0; i < 3; i++) {
        const at = i * 6.2 + 1.2;
        addPlank(stage, {
            points: [[at, 0.96], [at + 1.3, 0.96], [at + 1.0, 0.7], [at + 0.3, 0.7]],
            color: '#72969f',
            z: -1.1
        });
        addPlank(stage, {
            points: [[at + 0.7, 1.03], [at + 0.7, 1.93], [at + 0.11, 1.03]],
            color: '#dbd0bd',
            z: -1.13
        });
    }
    const post = toPostcardX(layout, 3.35);
    const line = 3.8 + 1.22 * layout.lift;
    const lineStart = Math.min(post, toPostcardX(layout, 2.02));
    addBar(stage, { x: post - 0.08, y: 0, width: 0.16, height: line, color: '#ae9280', z: -0.54 });
    addBar(stage, { x: lineStart, y: line - 0.045, width: 1.33, height: 0.09, color: '#e6ca8d', z: -0.41 });
    for (let i = 0; i < 4; i++) {
        addBar(stage, {
            x: lineStart + 0.32 * i,
            y: line - 0.05,
            width: 0.16,
            height: 0.1,
            color: '#bb6545',
            z: -0.31
        });
    }
}

function toPostcardX(layout: PostcardLayout, offset: number): number {
    return layout.center + layout.direction * offset;
}
