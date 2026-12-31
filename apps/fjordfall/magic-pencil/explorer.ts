import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const ochre = 0xe69517;
const gold = 0xffbd32;
const seam = 0xb46614;
const leather = 0x563525;
const canvas = 0x906339;
const webbing = 0x382b25;
const brass = 0xf2ca78;
const skin = 0xc98255;
const hair = 0x362120;

export class Explorer {
    readonly model = new THREE.Group();
    private readonly hips = new THREE.Group();
    private readonly jacket = createJacket();
    private readonly head = createHead();
    private readonly leftArm = createArm(-1);
    private readonly rightArm = createArm(1);
    private readonly leftLeg = createLeg(-1);
    private readonly rightLeg = createLeg(1);

    constructor() {
        // Keep the scene anchor in metres and the articulated parts in centimetres.
        this.hips.scale.setScalar(.01);
        this.model.add(this.hips);
        this.hips.add(this.jacket, this.leftLeg.thigh, this.rightLeg.thigh);
        this.head.position.set(0, 62, -2);
        this.jacket.add(this.head, this.leftArm, this.rightArm);
        this.pose(0, false);
    }

    pose(seconds: number, walking: boolean): void {
        const breath = Math.sin(2.4 * seconds);
        const stride = walking ? Math.sin(8 * seconds) : 0;
        const swing = walking ? Math.cos(8 * seconds) : 0;
        const drop = 4 * stride * stride;
        this.hips.position.y = (94 - drop) * .01;
        this.leftLeg.pose(25 * stride, 84 - drop - 9 * Math.max(0, swing));
        this.rightLeg.pose(-25 * stride, 84 - drop + 9 * Math.min(0, swing));

        this.jacket.position.y = .65 * breath;
        this.jacket.rotation.set(walking ? -.105 : -.035, .105 * stride, -.022 * swing);
        this.leftArm.rotation.x = -.31 * stride;
        this.rightArm.rotation.x = .31 * stride;
        this.head.rotation.set(.055 + .02 * breath, walking ? -.08 * stride : .15 * Math.sin(seconds), 0);
    }
}

interface Leg {
    readonly thigh: THREE.Mesh;
    pose(advance: number, reach: number): void;
}

function createLeg(side: number): Leg {
    const thigh = createJoint([
        block([0, -19, 0], [19, 47, 22], 0x594837),
        block([side * 9, -20, 1], [5, 18, 16], 0x493b31),
        block([side * 10, -13, 1], [5, 5, 17], 0x745838),
        block([0, -36, 1], [19.5, 4, 21], 0x463734)
    ]);
    const shin = createJoint([
        block([0, -15, 0], [16, 38, 18], 0x514435),
        block([0, -2, -6], [17, 13, 10], 0x362f2b),
        block([0, -24, 0], [17, 5, 19], 0x69553f),
        block([0, -31, 0], [15, 7, 17], 0x302a26)
    ]);
    const boot = createBoot();
    thigh.position.x = 12.5 * side;
    thigh.add(shin);
    shin.position.y = -42;
    shin.add(boot);
    boot.position.y = -42;

    return {
        thigh,
        pose(advance: number, reach: number) {
            // Solve two equal leg segments to keep the supporting sole flush with the ground.
            const bend = Math.acos(Math.min(1, Math.hypot(advance, reach) / 84));
            thigh.rotation.x = Math.atan2(advance, reach) + bend;
            shin.rotation.x = -2 * bend;
            boot.rotation.x = -thigh.rotation.x - shin.rotation.x;
        }
    };
}

function createBoot() {
    return createJoint([
        block([0, -8, -5], [18, 4, 32], 0x251e1c),
        block([0, -5, -5], [17.7, 2, 31], 0xaa7140),
        block([0, -1, -5], [17, 8, 30], leather),
        block([0, -2, -17], [17.5, 6, 8], 0x392622),
        block([0, 5, 0], [17, 12, 21], 0x76422a),
        block([0, 11, 0], [18, 4, 22], webbing),
        block([0, 7, 11], [4, 11, 2], canvas),
        block([0, 6, -11], [11, 2, 2], brass),
        block([0, 2, -12], [12, 2, 2], brass)
    ]);
}

function createJacket() {
    const parts = [
        block([0, 0, 0], [42, 16, 28], seam),
        block([0, 22, 0], [40, 40, 27], ochre),
        block([0, 44, 0], [45, 26, 29], ochre),
        block([0, 27, -14], [2, 58, 2], webbing),
        block([0, 11, 0], [43, 7, 31], leather),
        block([0, 11, -16], [8, 5, 2], brass),
        ...createPack(),
        block([0, 57, 6], [36, 10, 33], seam),
        block([0, 61, 7], [34, 9, 32], gold),
        block([0, 56, 18], [29, 9, 15], ochre),
        block([0, 52, 21], [21, 6, 10], seam),
        block([0, 64, 0], [24, 6, 19], 0x473128)
    ];
    for (const side of [-1, 1]) {
        parts.push(
            block([side * 16, 53, 0], [7, 12, 34], leather),
            block([side * 15, 34, -15], [6, 36, 5], webbing),
            block([side * 15, 30, -18], [6.5, 4, 2], canvas)
        );
    }
    return createJoint(parts);
}

function createPack() {
    const parts = [
        block([0, 25, 23], [35, 48, 20], webbing),
        block([0, 27, 26], [33, 41, 21], canvas),
        block([0, 42, 27], [36, 12, 24], 0xb4814e),
        block([0, 35, 37], [34, 4, 5], leather),
        block([0, 18, 36], [26, 22, 9], 0x775033),
        block([0, 26, 40], [27, 7, 4], 0xa77142),
        block([0, 17, 41], [4, 14, 3], leather),
        block([0, 21, 43], [5, 3, 2], brass),
        block([0, 41, 39], [8, 5, 2], 0xedd395)
    ];
    for (const side of [-1, 1]) {
        parts.push(
            block([side * 10, 43, 28], [4, 13, 25], leather),
            block([side * 10, 34, 40], [3.8, 12, 3], webbing),
            block([side * 10, 34, 42], [5, 4, 2], brass),
            block([side * 18, 19, 26], [8, 23, 15], leather),
            block([side * 18, 28, 26], [9, 6, 16], canvas),
            block([side * 18, 21, 34], [4, 11, 2], webbing),
            block([side * 18, 23, 35], [4.5, 3, 2], brass)
        );
    }
    return parts;
}

function createArm(side: number) {
    const arm = createJoint([
        block([0, -12, 0], [15, 35, 19], ochre),
        block([0, 4, 0], [13, 6, 17], gold),
        block([0, -25, 2], [15.5, 10, 17], seam),
        block([0, -36, 0], [14, 20, 16], ochre).rotateX(.1).translate(0, 0, 3),
        block([0, -47, -3], [13.6, 9, 15], ochre),
        block([0, -52, -4], [13, 5, 14], leather),
        block([0, -59, -5], [9, 12, 11], skin),
        block([-3 * side, -58, -10], [5, 7, 5], skin)
    ]);
    arm.position.set(side * 25, 49, 0);
    arm.rotation.z = side * .09;
    return arm;
}

function createHead() {
    const parts = [
        block([0, 5, 0], [14, 12, 15], skin),
        block([0, 15, -1], [20, 21, 21], skin),
        block([0, 8, -7], [19, 8, 11], 0x653826),
        block([0, 13, -12], [4, 5, 4], 0xb16a43),
        block([0, 9, -13], [7, 1, 1], hair),
        block([0, 16, 6], [22, 18, 13], hair),
        block([0, 23, 0], [23, 8, 24], hair),
        block([-3, 27, 1], [15, 4, 18], 0x563022),
        block([5, 26, -4], [10, 4, 14], 0x48271c),
        block([-5, 23, -11], [12, 6, 5], 0x49261b),
        block([-6, 21, 11], [8, 6, 4], 0x472820),
        block([3, 16, 12], [6, 9, 3], 0x27191a)
    ];
    for (const side of [-1, 1]) {
        parts.push(
            block([side * 11, 13, -2], [3, 6, 5], skin),
            block([side * 10, 18, -5], [3.25, 8, 7], hair),
            block([side * 5, 15, -12], [2, 2, 1], hair),
            block([side * 5, 18, -12], [6, 2, 1], hair)
        );
    }
    return createJoint(parts);
}

function block(center: THREE.Vector3Tuple, size: THREE.Vector3Tuple, colour: number) {
    const shape = new THREE.BoxGeometry(...size).translate(...center);
    const { r, g, b } = new THREE.Color(colour);
    const colours = new THREE.BufferAttribute(new Float32Array(shape.getAttribute('position').count * 3), 3);
    for (let i = 0; i < colours.count; i++) {
        colours.setXYZ(i, r, g, b);
    }
    return shape.setAttribute('color', colours);
}

function createJoint(parts: THREE.BufferGeometry[]) {
    const mesh = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ vertexColors: true }));
    mesh.castShadow = true;
    return mesh;
}
