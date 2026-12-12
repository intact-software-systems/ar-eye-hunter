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
    if (name === 'pancake') {
        addBar(group, { x: -0.38, y: -0.05, width: 0.76, height: 0.055, color: '#eeb468', z: 0.13 });
        addBar(group, { x: -0.14, y: 0.07, width: 0.21, height: 0.07, color: '#ffe88d', z: 0.14 });
    }
    else if (name === 'spring-spatula') {
        addBar(group, { x: -1.4, y: -0.11, width: 0.83, height: 0.22, color: '#87513d', z: 0.14 });
        addDisc(group, { x: 0, y: 0, radius: 0.12, color: '#c89d64', z: 0.2 });
    }
    else if (name === 'scope-pins') {
        addPlank(group, { points: [[7.8, 0.25], [8.45, 2.85], [8.62, 2.85], [8.1, 0.25]], color: '#96745e', z: -0.24 });
        addPlank(group, { points: [[9.22, 0.25], [8.55, 2.85], [8.4, 2.85], [8.95, 0.25]], color: '#aa886c', z: -0.26 });
    }
    else if (name === 'filing-desk') {
        addDisc(group, { x: 6.8, y: 1.14, radius: 0.24, color: '#dcb257', z: -0.18 });
        addDisc(group, { x: 6.80, y: 1.42, radius: 0.07, color: '#bb853c', z: -0.18 });
    }
    else if (name === 'bell-stand') {
        addBar(group, { x: 0.62, y: -6, width: 0.16, height: 6.2, color: '#86694d', z: -0.6 });
        addBar(group, { x: -0.16, y: -0.02, width: 0.94, height: 0.18, color: '#b08966', z: -0.45 });
        addDisc(group, { x: 0, y: 0, radius: 0.095, color: '#695749', z: 0.15 });
    }
    else if (name === 'relay-bell') {
        addBar(group, { x: -0.045, y: -0.19, width: 0.09, height: 0.2, color: '#885931', z: 0.1 });
        addBar(group, { x: -0.4, y: -0.74, width: 0.8, height: 0.08, color: '#ffe29b', z: 0.13 });
    }
    else if (name === 'release-gate') {
        for (const y of [-0.37, -0.08, 0.21]) {
            addBar(group, { x: -0.08, y, width: 0.16, height: 0.12, color: '#fff1d2', z: 0.12 });
        }
    }
    else if (name === 'amber-marble' || name === 'blue-marble') {
        addDisc(group, { x: -0.085, y: 0.09, radius: 0.064, color: '#fff6d9', z: 0.21 });
    }
    else if (name === 'finish-cup') {
        for (const x of [-1.2, -0.6, 0, 0.6, 1.2]) {
            addBar(group, { x, y: -0.12, width: 0.26, height: 0.24, color: '#fff1d2', z: 0.14 });
        }
    }
    else if (name === 'ferry') {
        // The wheelhouse sits behind the open vehicle deck.
        addBar(group, { x: -1.5, y: -0.02, width: 0.72, height: 0.54, color: '#f4deac', z: -0.35 });
        addBar(group, { x: -1.56, y: 0.51, width: 0.84, height: 0.09, color: '#ae553c', z: -0.19 });
        addBar(group, { x: -1.4, y: 0.21, width: 0.48, height: 0.2, color: '#46777e', z: -0.18 });
        for (const x of [-1.15, 0, 1.15]) {
            addDisc(group, { x, y: -0.28, radius: 0.15, color: '#36474a', z: 0.18 });
            addDisc(group, { x, y: -0.28, radius: 0.07, color: '#597f7f', z: 0.25 });
        }
    }
    else if (name === 'mail-van') {
        addPlank(group, {
            points: [[0.24, 0.29], [0.75, 0.29], [0.58, 0.59], [0.24, 0.59]], color: '#375d63', z: 0.13
        });
        addBar(group, { x: -0.71, y: 0.13, width: 0.62, height: 0.36, color: '#fff5d8', z: 0.14 });
        addPlank(group, {
            points: [[-0.7, 0.49], [-0.4, 0.28], [-0.1, 0.49]], color: '#d39660', z: 0.25
        });
    }
    else if (name === 'rear-wheel' || name === 'front-wheel') {
        addDisc(group, { x: 0, y: 0, radius: 0.14, color: '#a7b4ac', z: 0.23 });
        addDisc(group, { x: 0.07, y: 0, radius: 0.032, color: '#435454', z: 0.31 });
    }
    else if (name === 'apple') {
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
