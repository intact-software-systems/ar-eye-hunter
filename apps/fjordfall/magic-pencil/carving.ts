import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { ClayFriend } from '../living-clay/clay-friend.ts';
import type { ClayVolume } from '../living-clay/clay-volume.ts';
import { paintMask } from '../living-clay/paint.ts';

export class Carving {
    readonly model = new THREE.Group();
    readonly body = new THREE.Mesh(
        new THREE.BufferGeometry(),
        new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: .67, metalness: .09 })
    );
    private readonly gaze = new THREE.Group();
    private readonly left = createEye(-1);
    private readonly right = createEye(1);
    private floor = 0;

    constructor() {
        this.gaze.visible = false;
        this.gaze.add(this.left, this.right);
        this.model.add(this.body, this.gaze);
    }

    show(volume: ClayVolume, ink: readonly THREE.Vector3[], awake: boolean) {
        const surface = volume.surface();
        surface.computeBoundingBox();
        const bounds = surface.boundingBox!;
        this.floor = bounds.min.y;
        const centre = applyFinish(surface, bounds, ink);
        this.body.geometry.dispose();
        this.body.geometry = surface;
        this.body.updateMorphTargets();

        const spacing = Math.min(.29, (bounds.max.x - bounds.min.x) * .16, (bounds.max.z - bounds.min.z) * .24);
        // Pick the unposed surface in local coordinates even while the sketchbook rotates.
        const local = new THREE.Mesh(surface, this.body.material);
        const ray = new THREE.Raycaster(centre.clone(), new THREE.Vector3(0, 0, -1));
        ray.ray.origin.z = bounds.max.z + 1;
        this.left.visible = false;
        this.right.visible = false;
        for (const distance of [spacing, spacing * .7, spacing * .45]) {
            ray.ray.origin.x = centre.x - distance;
            const left = ray.intersectObject(local)[0];
            ray.ray.origin.x = centre.x + distance;
            const right = ray.intersectObject(local)[0];
            if (left?.normal && right?.normal) {
                placeEye(this.left, left, distance);
                placeEye(this.right, right, distance);
                break;
            }
        }
        this.gaze.visible = awake;
    }

    pose(seconds: number, motion: ClayFriend.Motion, expression?: ClayFriend.Expression) {
        const { awake, moving, flying } = motion;
        const breath = awake ? Math.sin(seconds * 2.2) : 0;
        const stride = awake && moving && !flying ? Math.sin(seconds * 7) : 0;
        const glide = awake && flying ? .45 + .09 * Math.sin(seconds * 3.5) : 0;
        const delight = expression?.delight ?? 0;
        this.gaze.visible = awake;
        const blink = THREE.MathUtils.smoothstep(Math.abs(seconds % 5 - 4.5), 0, .12);
        for (const eye of [this.left, this.right]) {
            eye.scale.y = eye.scale.x * (.08 + .92 * blink) * (1 + .25 * (expression?.waking ?? 0) - .23 * delight);
        }

        const flex = this.body.morphTargetInfluences;
        if (flex) {
            flex[0] = awake && flying ? Math.sin(seconds * 6) : 0;
            flex[1] = stride;
        }
        this.model.scale.y = 1 + .009 * breath;
        this.model.position.y = -this.floor * this.model.scale.y + glide + .075 * stride * stride;
        this.model.rotation.set(-.07 * delight, expression?.turn ?? 0, .035 * stride + .008 * breath);
    }
}

function placeEye(eye: THREE.Mesh, hit: THREE.Intersection, spacing: number) {
    eye.visible = true;
    eye.position.copy(hit.point);
    eye.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), hit.normal!.normalize());
    eye.scale.setScalar(Math.min(1, spacing / .25));
}

function applyFinish(surface: THREE.BufferGeometry, bounds: THREE.Box3, ink: readonly THREE.Vector3[]) {
    const vertices = surface.attributes.position;
    const colours = new Float32Array(vertices.count * 3);
    const wings = new Float32Array(vertices.count * 3);
    const gait = new Float32Array(vertices.count * 3);
    const painted = paintMask(ink);
    const colour = new THREE.Color();
    const centre = new THREE.Vector3();
    const point = new THREE.Vector3();
    const size = bounds.getSize(new THREE.Vector3());
    const middle = bounds.getCenter(new THREE.Vector3());
    let best = -Infinity;
    for (let i = 0; i < vertices.count; i++) {
        point.fromBufferAttribute(vertices, i);
        const height = (point.y - bounds.min.y) / size.y;
        const score = point.z - .75 * Math.hypot(point.x - middle.x, point.y - middle.y - size.y * .09);
        if (score > best) {
            best = score;
            centre.copy(point);
        }

        const edge = Math.abs(point.x - middle.x) / size.x;
        wings[3 * i + 1] = .32 * size.x * Math.max(0, edge - .24);
        gait[3 * i + 2] = .19 * Math.tanh(point.x * 7) * THREE.MathUtils.smoothstep(1 - height, .63, 1);
        if (painted(point)) {
            colour.setHex(0xffbe49);
        }
        else {
            stain(colour, point, height);
        }
        colour.toArray(colours, i * 3);
    }
    surface.morphTargetsRelative = true;
    surface.morphAttributes.position = [new THREE.BufferAttribute(wings, 3), new THREE.BufferAttribute(gait, 3)];
    surface.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    return centre;
}

function stain(colour: THREE.Color, { x, y, z }: THREE.Vector3, height: number) {
    const grain = y - .33 * x + .095 * Math.sin(5 * x + 2 * z) + .026 * Math.sin(14 * x + 6 * z);
    const facet = Math.floor(7 * grain) * 5 + Math.floor(5 * (x + z - .39 * y));
    const ivory = height < .25 + .06 * Math.cos(4 * x - z) + .018 * Math.sin(12 * x);
    const vein = Math.abs(Math.sin(grain * 5.6 + 1.1)) < .112 && Math.sin(x * 4 + z * 2) > -.28;
    colour.setHex(ivory ? 0xf4dfb7 : 0x356776);
    colour.multiplyScalar(.92 + .23 * Math.sin(facet * 42) + .11 * Math.cos(grain * 78));
    if (vein) {
        colour.setHex(0xe1ad58);
    }
}

function createEye(side: number) {
    const socket = createInlay([.119, .055, .032], 0x0b1821);
    const iris = createInlay([.078, .039, .026], 0xffab21).translate(0, 0, .016);
    const pupil = createInlay([.018, .033, .012], 0x120f0d).translate(0, 0, .036);
    const glint = createInlay([.01, .009, .006], 0xfff8cc).translate(-.018, .013, .044);
    const eye = mergeGeometries([socket, iris, pupil, glint]).rotateZ(side * .22);
    return new THREE.Mesh(eye, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .34 }));
}

function createInlay(size: THREE.Vector3Tuple, tint: number) {
    const stone = new THREE.OctahedronGeometry(1, 1).scale(...size);
    const colours = new Float32Array(stone.attributes.position.count * 3);
    const colour = new THREE.Color(tint);
    for (let i = 0; i < colours.length; i += 3) {
        colour.toArray(colours, i);
    }
    return stone.setAttribute('color', new THREE.BufferAttribute(colours, 3));
}
