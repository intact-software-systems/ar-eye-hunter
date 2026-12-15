import * as THREE from 'three';

const sole = 0x26243c;
const ivory = 0xfff5d1;
const brass = 0xffb139;

// Work in units of leg height, with the floor at zero and the nose pointing down -X.
export class JointedLegs {
    readonly hips: THREE.Vector3[] = [];
    readonly mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial(), 16);
    private readonly transform = new THREE.Matrix4();
    private readonly size = new THREE.Vector3();
    private readonly color = new THREE.Color();
    private readonly tint: number;
    private readonly height: number;
    private index = 0;
    private distance?: number;

    constructor(height: number, side: number, tint: number) {
        this.height = height;
        this.tint = tint;
        this.mesh.scale.setScalar(height);
        this.mesh.position.y = -height;
        for (const sign of [-1, 1]) {
            this.hips.push(new THREE.Vector3(0, 0, sign * (side * .72 + height * .24)));
        }
        this.pose(0);
    }

    pose(distance: number) {
        if (distance === this.distance) {
            return;
        }

        this.index = 0;
        for (const [i, hip] of this.hips.entries()) {
            const cycle = distance / (1.36 * this.height) + i * .5;
            const phase = cycle - Math.floor(cycle);
            const swing = Math.max(0, phase * 2 - 1);
            // The stance foot moves backwards exactly as far as the body moves forwards.
            const x = phase <= .5 ? (phase - .25) * 1.36 : .34 * Math.cos(Math.PI * swing);
            const y = .18 + .24 * Math.sin(Math.PI * swing) ** 2;
            this.walk(x, y, hip.z / this.height);
        }
        this.distance = distance;
        this.mesh.instanceMatrix.needsUpdate = true;
        this.mesh.boundingSphere = null;
        this.mesh.boundingBox = null;
    }

    private walk(x: number, y: number, z: number) {
        // Intersect two equal-length links. The forward solution keeps both knees facing the nose.
        const drop = 1 - y;
        const reach = Math.hypot(x, drop);
        const bend = Math.sqrt(.48 ** 2 - reach ** 2 / 4) / reach;
        const kneeX = x / 2 - drop * bend;
        const kneeY = 1 - drop / 2 - x * bend;
        this.block(0, 1, z, .24, .18, .23, sole);
        this.link(0, 1, kneeX, kneeY, z);
        this.link(kneeX, kneeY, x, y, z);
        this.block(kneeX, kneeY, z, .21, .21, .24, this.tint);
        this.block(kneeX, kneeY, z, .11, .11, .26, brass);
        this.block(x, y + .055, z, .26, .10, .29, ivory);
        this.block(x - .065, y - .045, z, .45, .17, .31, this.tint);
        this.block(x - .065, y - .145, z, .47, .07, .33, sole);
    }

    private link(x: number, y: number, endX: number, endY: number, z: number) {
        this.block((endX + x) / 2, (endY + y) / 2, z, .13, .48, .13, sole, Math.atan2(x - endX, endY - y));
    }

    private block(x: number, y: number, z: number, w: number, h: number, d: number, color: number, angle = 0) {
        this.transform.makeRotationZ(angle).scale(this.size.set(w, h, d)).setPosition(x, y, z);
        this.mesh.setMatrixAt(this.index, this.transform);
        if (this.distance === undefined) {
            this.mesh.setColorAt(this.index, this.color.setHex(color));
        }
        this.index++;
    }

    dispose() {
        this.mesh.dispose();
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
    }
}
