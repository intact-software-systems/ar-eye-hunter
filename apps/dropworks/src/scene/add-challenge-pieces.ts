import {
    CircleShape,
    PolygonShape
} from 'planck';
import type {
    Body,
    Fixture
} from 'planck';
import * as THREE from 'three';

import type { ChallengeWorld } from '../challenges/challenge-world.ts';
import { resolvePostcardLayout } from '../challenges/postcard-layout.ts';
import { addDrawbridgePieces } from './add-drawbridge-pieces.ts';
import { addPostcardScenery } from './add-postcard-scenery.ts';
import { addSetDressing } from './add-set-dressing.ts';
import {
    addBar,
    addDisc,
    addPlank
} from './wooden-pieces.ts';

/** Draws a board's scenery and returns one group per moving prop, keyed by its physics prop name. */
export function addChallengePieces(
    stage: THREE.Object3D,
    key: string,
    preview: ChallengeWorld
): Map<string, THREE.Group> {
    if (key === 'drawbridge') {
        return addDrawbridgePieces(stage);
    }
    const layout = resolvePostcardLayout(key);
    if (layout === undefined) {
        addSetDressing(stage, key);
    }
    else {
        addPostcardScenery(stage, layout);
    }
    const moving = new Map<string, THREE.Group>();
    for (const [name, body] of preview.props) {
        const group = createPropGroup(name, body);
        stage.add(group);
        moving.set(name, group);
    }
    return moving;
}

/** Each prop is drawn from its own fixtures, which carry their colour as user data. */
function createPropGroup(name: string, body: Body): THREE.Group {
    const group = new THREE.Group();
    for (let fixture = body.getFixtureList(); fixture !== null; fixture = fixture.getNext()) {
        addFixturePiece(group, fixture);
    }
    addPropDecoration(group, name);
    return group;
}

function addFixturePiece(group: THREE.Group, fixture: Fixture): void {
    const shape = fixture.getShape();
    const color = fixture.getUserData();
    if (typeof color !== 'string') {
        throw new Error('A prop fixture has no colour.');
    }
    if (shape instanceof CircleShape) {
        const center = shape.getCenter();
        addDisc(group, { x: center.x, y: center.y, radius: shape.getRadius(), color, z: 0.12 });
    }
    else if (shape instanceof PolygonShape) {
        const points = shape.m_vertices.map((vertex): readonly [number, number] => [vertex.x, vertex.y]);
        addPlank(group, { points, color, z: 0 });
    }
    else {
        throw new Error('A prop fixture has a ' + shape.getType() + ' shape, which the board cannot draw.');
    }
}

function addPropDecoration(group: THREE.Group, name: string): void {
    if (name === 'apple') {
        addBar(group, { x: -0.019, y: 0.27, width: 0.048, height: 0.18, color: '#674c37', z: 0.18 });
        addPlank(group, {
            points: [[0.01, 0.36], [0.12, 0.48], [0.27, 0.46], [0.17, 0.36]],
            color: '#5d854e',
            z: 0.14
        });
        addDisc(group, { x: -0.12, y: 0.13, radius: 0.054, color: '#ffd09b', z: 0.2 });
    }
    else if (name === 'suitcase') {
        addSuitcaseDecoration(group);
    }
    else if (name === 'egg' || name === 'yolk') {
        addDisc(group, { x: -0.09, y: 0.1, radius: name === 'egg' ? 0.06 : 0.045, color: '#fff2cb', z: 0.13 });
    }
    else if (name === 'vase') {
        for (const x of [-0.24, 0, 0.24]) {
            addPlank(group, {
                points: [[x - 0.095, 0], [x, 0.1], [x + 0.095, 0], [x, -0.1]],
                color: '#e6d8aa',
                z: 0.16
            });
        }
        addBar(group, { x: -0.28, y: -0.48, width: 0.56, height: 0.07, color: '#e6d8aa', z: 0.13 });
    }
    else if (name === 'shutter') {
        for (let x = 0.2; x < 2.95; x += 0.32) {
            addBar(group, { x, y: -0.095, width: 0.038, height: 0.19, color: '#3d6754', z: 0.11 });
        }
    }
}

function addSuitcaseDecoration(group: THREE.Group): void {
    for (const x of [-0.61, 0.47]) {
        addBar(group, { x, y: -0.61, width: 0.13, height: 1.22, color: '#68422f', z: 0.12 });
        addBar(group, { x: x - 0.02, y: 0.07, width: 0.17, height: 0.13, color: '#d5ad62', z: 0.23 });
    }
    addBar(group, { x: -0.27, y: 0.49, width: 0.54, height: 0.08, color: '#543d32', z: 0.2 });
    addPlank(group, {
        points: [[0.04, -0.42], [0.37, -0.32], [0.29, -0.09], [-0.04, -0.19]],
        color: '#e6c58a',
        z: 0.14
    });
}
