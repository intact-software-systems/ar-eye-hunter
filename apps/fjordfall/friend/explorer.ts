import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const amber = 0xffad0c;
const sunflower = 0xffd039;
const scarf = 0xe84735;
const skin = 0xffba85;
const hair = 0x612f25;
const ink = 0x291d2b;
const sea = 0x168282;

export class Explorer {
    readonly model = new THREE.Group();
    private readonly coat = createCoat();
    private readonly head = createHead();
    private readonly eyes = createEyes();
    private readonly leftArm = createArm();
    private readonly rightArm = createArm();
    private readonly leftBoot = createBoot();
    private readonly rightBoot = createBoot();

    constructor() {
        this.model.add(this.coat, this.leftBoot, this.rightBoot);
        this.coat.add(this.head, this.leftArm, this.rightArm);
        this.head.add(this.eyes);
        this.head.position.y = 1.18;
        this.leftArm.position.set(.26, .73, 0);
        this.rightArm.position.set(-.26, .73, 0);
        this.leftArm.rotation.z = .27;
        this.rightArm.rotation.z = -.27;
        this.pose(0, false);
    }

    pose(seconds: number, walking: boolean): void {
        const breath = Math.sin(seconds * 2.5);
        const stride = walking ? Math.sin(seconds * 10) : 0;
        const lift = walking ? Math.cos(seconds * 10) : 0;
        this.leftBoot.position.set(.135, .09 * Math.max(0, lift), stride * .155);
        this.rightBoot.position.set(-.135, .09 * Math.max(0, -lift), -stride * .155);
        this.coat.position.y = walking ? .048 * lift * lift : .017 * breath;
        this.coat.rotation.y = stride * .12;
        this.leftArm.rotation.x = .59 * stride - .13 + .04 * breath;
        this.rightArm.rotation.x = -.59 * stride - .13 + .04 * breath;
        this.head.rotation.set(-.42 + .045 * breath, walking ? 0 : .16 * Math.sin(seconds * 1.5), stride * .06);
        this.eyes.scale.y = Math.min(1, .1 + 11 * Math.abs(seconds % 3.8 - 3.2));
    }
}

function createHead() {
    const hood = new THREE.SphereGeometry(1, 28, 20).scale(.466, .427, .432).translate(0, 0, -.04);
    const rim = new THREE.TorusGeometry(.37, .068, 10, 36).scale(1.06, .97, 1).translate(0, 0, .165);
    const face = new THREE.SphereGeometry(1, 28, 20).scale(.368, .317, .25).translate(0, -.012, .159);
    const smile = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(-.069, -.08, .402),
        new THREE.Vector3(0, -.162, .39),
        new THREE.Vector3(.069, -.08, .402)
    );
    const parts = [
        tint(hood, amber),
        tint(rim, sunflower),
        tint(face, skin),
        tint(new THREE.TubeGeometry(smile, 12, .015, 6), ink),
        oval([0, -.042, .409], [.033, .026, .022], 0xf68a60),
        oval([-.085, .201, .301], [.18, .085, .087], hair).rotateZ(.22),
        oval([.093, .22, .28], [.145, .08, .085], hair).rotateZ(-.38)
    ];
    for (const side of [-1, 1]) {
        parts.push(
            oval([side * .295, .112, .261], [.055, .131, .055], hair),
            oval([0, 0, 0], [.055, .032, .018], 0xff7866).rotateY(side * .48).translate(side * .224, -.078, .353),
            oval([side * .155, .104, .365], [.05, .014, .011], hair)
        );
    }
    return createJoint(parts);
}

function createEyes() {
    const parts = [];
    for (const side of [-1, 1]) {
        parts.push(
            oval([side * .142, 0, .385], [.053, .07, .037], ink),
            oval([side * .142 - .012, .024, .418], [.018, .02, .012], 0xffffff)
        );
    }
    return createJoint(parts);
}

function createCoat() {
    const shell = new THREE.CylinderGeometry(.234, .3, .437, 24).scale(1, 1, .85).translate(0, .574, 0);
    const collar = new THREE.TorusGeometry(.267, .09, 10, 24).rotateX(Math.PI / 2).translate(0, .811, 0);
    return createJoint([
        tint(shell, amber),
        oval([0, .36, 0], [.301, .07, .255], sunflower),
        oval([0, .764, 0], [.288, .102, .235], amber),
        oval([0, .58, -.261], [.323, .29, .157], sea),
        oval([0, .672, -.364], [.285, .15, .083], 0x38bca7),
        oval([0, .561, -.445], [.057, .063, .019], sunflower),
        tint(collar, scarf),
        oval([-.15, .703, .232], [.078, .167, .041], scarf).rotateZ(.09),
        oval([0, .576, .23], [.013, .209, .014], 0xae5820),
        oval([0, .6, .241], [.033, .033, .018], 0xfff5c2),
        oval([0, .47, .255], [.033, .033, .018], 0xfff5c2)
    ]);
}

function createArm() {
    return createJoint([
        oval([0, -.118, 0], [.116, .205, .119], amber),
        oval([0, -.248, 0], [.112, .065, .116], sunflower),
        oval([0, -.331, 0], [.09, .1, .094], skin),
        oval([0, -.311, .074], [.051, .056, .05], skin)
    ]);
}

function createBoot() {
    return createJoint([
        oval([0, .299, 0], [.102, .205, .097], 0x283653),
        oval([0, .174, 0], [.126, .07, .127], sea),
        oval([0, .111, .04], [.125, .103, .168], 0x1a505c),
        oval([0, .047, .045], [.128, .047, .171], 0x20253d)
    ]);
}

function oval(center: THREE.Vector3Tuple, radii: THREE.Vector3Tuple, colour: number) {
    return tint(new THREE.SphereGeometry(1, 14, 10).scale(...radii).translate(...center), colour);
}

function tint(shape: THREE.BufferGeometry, colour: number) {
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
