import * as THREE from 'three';

import type { ThreeRigidModels } from '../../../../../packages/game-assets/three/three-rigid-models.ts';

import { partColours } from '../../abilities/part-colours.tsx';
import { BLOCK_SIZE } from '../../drawing/extrusion.ts';
import { faceStepLimit, type FeaturePosition } from '../../drawing/face/face-details.ts';
import type { Point } from '../../play/visibility.ts';
import type { FaceDesign } from '../../world/fjord-world.ts';
import { disposeTree } from '../dispose-tree.ts';
import { EffectMarks } from '../world-effect/effect-marks.ts';
import { drawFacialFeatures } from './draw-facial-features.ts';
import { PebbleEye } from './pebble-eye.ts';

export const pipEyes = {
    style: 'Pair',
    personality: 'Shy',
    tint: partColours.Aqua,
    flip: false
} as const satisfies FaceExpression.Design;

interface EyePose {
    readonly attention: number;
    readonly tick: number;
    readonly reduced: boolean;
    readonly shy: boolean;
}
export namespace FaceExpression {
    export type Design = Omit<FaceDesign, 'face' | 'version'>;
}
export class FaceExpression {
    readonly root = new THREE.Group();
    private readonly direction = new THREE.Vector3();
    private readonly design: FaceExpression.Design;
    private readonly eyes: PebbleEye[] = [];
    private readonly features?: EffectMarks;
    private readonly lid?: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;

    constructor(design: FaceExpression.Design, span: number) {
        this.design = design;
        if (design.brows || design.nose || design.mouth) {
            // Four brow strokes, five cheek and nose marks, four mouth marks.
            this.features = new EffectMarks(13);
            this.features.scale.setScalar(span);
            drawFacialFeatures(this.features, design, { gaze: 0, greeting: 0 });
            this.root.add(this.features);
        }
        if (design.style === 'Lid') {
            this.lid = new THREE.Mesh(
                new THREE.PlaneGeometry(BLOCK_SIZE * .94, BLOCK_SIZE),
                new THREE.MeshBasicMaterial({ color: design.tint })
            );
            this.root.add(this.lid);
        }
        else {
            if (design.style === 'Pair') {
                this.addEye(span, -.28, design.positions?.leftEye);
                this.addEye(span, .28, design.positions?.rightEye);
            }
            else {
                this.addEye(span, 0);
            }
        }
    }

    private addEye(span: number, shift: number, position?: FeaturePosition) {
        const { design } = this;
        const width = span * (design.style === 'Pair' ? .44 : 1) / .93;
        const depth = width * (design.eyeDepth === 'Flat' ? .22 : design.eyeDepth === 'Raised' ? 2 : 1);
        const x = shift + (position?.x ?? 0) / faceStepLimit;
        const y = (position?.y ?? 0) / faceStepLimit;
        const socket = new THREE.Group();
        socket.position.set(x * span, y * span, depth * .11);
        socket.scale.set(design.flip ? -width : width, width, depth);
        const eye = new PebbleEye(design);
        socket.add(eye.root);
        this.root.add(socket);
        this.eyes.push(eye);
    }

    async load(models: ThreeRigidModels, redraw: () => void) {
        await Promise.all(this.eyes.map((eye) => eye.load(models, redraw)));
    }

    look(visitor: Point | undefined, tick: number, reduced: boolean) {
        const { design } = this;
        const direction = this.direction;
        let attention = 0;
        if (visitor) {
            this.root.getWorldPosition(direction);
            const distance = Math.hypot(direction.x - visitor.x, direction.y - visitor.y, direction.z - visitor.z);
            // Work in the animated surface's axes, but use metres for the approach.
            this.root.worldToLocal(direction.set(visitor.x, visitor.y, visitor.z)).normalize();
            attention = THREE.MathUtils.clamp((7 - distance) / 3, 0, 1) * THREE.MathUtils.clamp(direction.z * 4, 0, 1);
        }
        this.poseEyes({ attention, tick, reduced, shy: design.personality === 'Shy' });
    }
    glance(visitor: Point, tick: number, reduced: boolean) {
        this.root.worldToLocal(this.direction.set(visitor.x, visitor.y, visitor.z)).normalize();
        this.poseEyes({ attention: 1, tick, reduced, shy: false });
    }
    private poseEyes({ attention, tick, reduced, shy }: EyePose) {
        const { direction, design } = this;
        let x = THREE.MathUtils.clamp(direction.x * 1.8, -1, 1) * attention * (shy ? -1 : 1);
        let y = THREE.MathUtils.clamp(shy ? -.72 - direction.y : direction.y * 1.5 + .14, -1, 1) * attention;
        if (design.gaze && design.gaze !== 'Follow') {
            x = Number(design.gaze === 'Right') - Number(design.gaze === 'Left');
            y = Number(design.gaze === 'Up') - Number(design.gaze === 'Down');
        }
        const blink = reduced ? 1 : Math.min(1, .065 + Math.abs(tick % 209 - 152) / 6);
        const open = blink * (.88 + attention * (shy ? -.27 : .12));
        if (this.lid) {
            const height = 1 - open * .88;
            this.lid.scale.y = height;
            this.lid.position.set(0, (design.flip ? -1 : 1) * (1 - height) * BLOCK_SIZE * .5, .001);
            this.lid.rotation.z = x * .23 * blink;
        }
        for (const eye of this.eyes) {
            eye.pose(x * (design.flip ? -.12 : .12), y * .12, open);
        }
        if (this.features) {
            drawFacialFeatures(this.features, design, { gaze: x, greeting: attention * (shy ? -.35 : 1) });
        }
    }

    dispose() {
        this.root.removeFromParent();
        for (const eye of this.eyes) {
            eye.dispose();
        }
        this.lid?.geometry.dispose();
        this.lid?.material.dispose();
        if (this.features) {
            disposeTree(this.features);
        }
    }
}
