import * as THREE from 'three';

import { resolvePostcardLayout } from './challenges/postcard-layout.ts';
import { dressPostcard } from './postcard-scenery.js';
import { bar, disc, plank } from './wooden-pieces.js';

function dressSet(stage, key) {
    if (key === 'pottery') {
        bar(stage, 6.27, 2.2, 0.77, 3.27, '#89573b', -0.38);
        bar(stage, 6.36, 2.32, 0.58, 3.03, '#9eced0', -0.24);
        bar(stage, 6.32, 3.72, 0.66, 0.09, '#b67f4c', -0.12);
        disc(stage, 6.65, 5.35, 0.19, '#ba974e', 0.32);
        for (const x of [8.1, 12]) {
            plank(stage, [[x, 1.61], [x + 0.55, 1.61], [x, 1.1]], '#ae7953', -0.15);
        }
    }
    else if (key === 'breakfast') {
        bar(stage, 8.8, 0.63, 4.8, 0.35, '#698881', -0.3);
        bar(stage, 9.83, 0.98, 2.5, 0.1, '#ba5c35', -0.2);
        plank(
            stage,
            [[9.49, 1.72], [9.75, 1.08], [10.03, 0.98], [12.15, 0.98], [12.45, 1.08], [12.72, 1.72]],
            '#424846',
            -0.17
        );
        bar(stage, 9.49, 1.7, 3.23, 0.07, '#ab9f82', -0.09);
        plank(stage, [[12.58, 1.47], [14.08, 1.62], [14.24, 1.73], [14.12, 1.85], [12.58, 1.68]], '#604631', -0.1);
        disc(stage, 14.04, 1.73, 0.045, '#bf9b6b', 0.03);
    }
    else if (key === 'train') {
        for (const x of [1.48, 5.6, 9.9]) {
            plank(stage, [[x, 3.79], [x + 0.46, 3.79], [x, 3.36]], '#a37744', -0.13);
        }
        bar(stage, 9.34, 5.28, 0.42, 0.91, '#835f39', -0.18);
    }
}

function decorate(group, name) {
    if (name === 'apple') {
        bar(group, -.019, .27, .048, .18, '#674c37', .18);
        plank(group, [[.01, .36], [.12, .48], [.27, .46], [.17, .36]], '#5d854e', .14);
        disc(group, -.12, .13, .054, '#ffd09b', .2);
    }
    else if (name === 'suitcase') {
        for (const x of [-0.61, 0.47]) {
            bar(group, x, -0.61, 0.13, 1.22, '#68422f', 0.12);
            bar(group, x - 0.02, 0.07, 0.17, 0.13, '#d5ad62', 0.23);
        }
        bar(group, -0.27, 0.49, 0.54, 0.08, '#543d32', 0.2);
        plank(group, [[0.04, -0.42], [0.37, -0.32], [0.29, -0.09], [-0.04, -0.19]], '#e6c58a', 0.14);
    }
    else if (name === 'egg' || name === 'yolk') {
        disc(group, -0.09, 0.1, name === 'egg' ? 0.06 : 0.045, '#fff2cb', 0.13);
    }
    else if (name === 'vase') {
        for (const x of [-0.24, 0, 0.24]) {
            plank(group, [[x - 0.095, 0], [x, 0.1], [x + 0.095, 0], [x, -0.1]], '#e6d8aa', 0.16);
        }
        bar(group, -0.28, -0.48, 0.56, 0.07, '#e6d8aa', 0.13);
    }
    else if (name === 'shutter') {
        for (let x = 0.2; x < 2.95; x += 0.32) {
            bar(group, x, -0.095, 0.038, 0.19, '#3d6754', 0.11);
        }
    }
}

export function buildWorkshop(stage, key, preview) {
    const layout = resolvePostcardLayout(key);
    if (layout) {
        dressPostcard(stage, layout);
    }
    else {
        dressSet(stage, key);
    }
    const moving = new Map();
    for (const [name, body] of preview.props) {
        const group = new THREE.Group();
        for (let fixture = body.getFixtureList(); fixture; fixture = fixture.getNext()) {
            const shape = fixture.getShape();
            const color = fixture.getUserData();
            if (shape.getType() === 'circle') {
                const center = shape.getCenter();
                disc(group, center.x, center.y, shape.getRadius(), color, 0.12);
            }
            else {
                plank(group, shape.m_vertices.map((vertex) => [vertex.x, vertex.y]), color);
            }
        }
        decorate(group, name);
        stage.add(group);
        moving.set(name, group);
    }
    return moving;
}
