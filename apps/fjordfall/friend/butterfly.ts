import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { isStripe } from './skin-stroke.ts';

import type { Creature } from '../creature/sketchbook.ts';
import type { Spot } from './walk.ts';

export namespace Butterfly {
    export interface Frame {
        readonly dt: number;
        readonly friend: Spot & { readonly y: number; };
        readonly body: Creature | undefined;
        readonly reduced: boolean;
    }
}

export class Butterfly {
    readonly model = new THREE.Group();
    private readonly right = createWing();
    private readonly left = this.right.clone();
    private readonly origin = new THREE.Vector3();
    private readonly target = new THREE.Vector3();
    private patchX = -2.8;
    private phase: 'flowers' | 'approach' | 'perch' | 'departure' = 'flowers';
    private elapsed = 0;
    private seconds = 0;
    private drawing: Creature | undefined;
    private range = 0;

    constructor() {
        this.left.scale.x = -1;
        this.model.add(this.left, this.right, createThorax());
        this.model.position.set(this.patchX, .87, -1.6);
    }

    get perched(): boolean {
        return this.phase === 'perch';
    }

    step({ friend, body, dt, reduced }: Butterfly.Frame): void {
        if (body !== this.drawing) {
            this.drawing = body;
            this.range = body ? computeRange(body) : 0;
        }
        this.seconds += dt;
        this.elapsed += dt;
        const time = reduced ? 0 : this.seconds;
        const distance = Math.hypot(friend.x - this.patchX, friend.z + 1.6);
        if (this.phase === 'flowers' && body && distance <= this.range) {
            this.startFlight('approach');
        }
        if (!body && (this.phase === 'approach' || this.perched)) {
            this.startFlight('departure');
        }
        else if (this.perched && this.elapsed >= 2.4) {
            this.patchX *= -1;
            this.startFlight('departure');
        }

        if (this.phase === 'approach' || this.perched) {
            this.target.set(friend.x, friend.y + .08, friend.z);
        }
        else {
            this.target.set(
                this.patchX + .21 * Math.sin(time * 1.8),
                .87 + .12 * Math.sin(time * 3.6),
                -1.6 + .1 * Math.sin(time)
            );
        }
        this.fly(reduced);
        const flap = this.perched ? .38 + .18 * Math.sin(time * 4) : .49 + .47 * Math.sin(time * 17);
        this.right.rotation.z = flap;
        this.left.rotation.z = -flap;
        this.model.rotation.set(.54, .27 * Math.sin(time * 1.7), .09 * Math.sin(time * 2.7), 'YXZ');
    }

    private startFlight(phase: 'approach' | 'departure') {
        this.phase = phase;
        this.elapsed = 0;
        this.origin.copy(this.model.position);
    }

    private fly(reduced: boolean) {
        if (this.phase === 'flowers' || this.perched) {
            this.model.position.copy(this.target);
            return;
        }
        const approaching = this.phase === 'approach';
        const duration = approaching ? 1.35 : 2.25;
        const progress = Math.min(1, this.elapsed / duration);
        this.model.position.lerpVectors(this.origin, this.target, THREE.MathUtils.smoothstep(progress, 0, 1));
        if (!reduced) {
            this.model.position.y += .72 * Math.sin(Math.PI * progress);
            this.model.position.z += .25 * Math.sin(2 * Math.PI * progress);
        }
        if (progress === 1) {
            this.phase = approaching ? 'perch' : 'flowers';
            this.elapsed = 0;
        }
    }
}

function computeRange(body: Creature): number {
    const heights = body.outline.map((point) => point.y);
    const height = Math.max(...heights) - Math.min(...heights);
    let rise = 0;
    for (const part of body.parts) {
        if (isStripe(part)) {
            continue;
        }
        for (const point of part.points) {
            rise = Math.max(rise, point.y - part.points[0].y - part.radius);
        }
    }
    return 2.55 + Math.min(1.25, 3 * rise / Math.max(.01, height));
}

function createWing(): THREE.Mesh {
    const fore = new THREE.Shape();
    fore.moveTo(0, 0);
    fore.bezierCurveTo(.09, .28, .45, .47, .48, .29);
    fore.bezierCurveTo(.51, .06, .34, -.08, 0, 0);
    const hind = new THREE.Shape();
    hind.moveTo(0, .02);
    hind.bezierCurveTo(.48, .05, .4, -.31, .22, -.28);
    hind.bezierCurveTo(.06, -.26, .03, -.1, 0, .02);

    const pieces: THREE.BufferGeometry[] = [];
    for (const [shape, colour] of [[hind, 0xb576ff], [fore, 0xff546a]] as const) {
        const rim = new THREE.ShapeGeometry(shape).translate(0, 0, shape === fore ? .01 : 0);
        pieces.push(paint(rim, 0xffcd48));
        const centre = rim.clone().scale(.85, .83, 1).translate(.028, 0, .006);
        pieces.push(paint(centre, colour));
    }
    for (const [x, y, radius] of [[.345, .223, .059], [.39, .112, .026], [.25, -.155, .043]]) {
        const spot = new THREE.CircleGeometry(radius, 16).translate(x, y, .022);
        pieces.push(paint(spot, 0xfff6d5));
    }
    const geometry = mergeGeometries(pieces).rotateX(-Math.PI / 2);
    return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
}

function createThorax(): THREE.Mesh {
    const body = new THREE.SphereGeometry(1, 12, 10).scale(.042, .045, .17);
    const head = new THREE.SphereGeometry(.062, 12, 10).translate(0, .025, -.129);
    const pieces = [paint(body, 0x54224e), paint(head, 0x421637)];
    for (const side of [-1, 1]) {
        const stem = new THREE.SphereGeometry(1, 8, 6).scale(.011, .011, .09);
        stem.rotateY(-side * .55).translate(.052 * side, .05, -.23);
        const tip = new THREE.SphereGeometry(.023, 8, 6).translate(.1 * side, .05, -.304);
        pieces.push(paint(stem, 0x54224e), paint(tip, 0xffc13e));
    }
    return new THREE.Mesh(mergeGeometries(pieces), new THREE.MeshStandardMaterial({ vertexColors: true }));
}

function paint(geometry: THREE.BufferGeometry, colour: number): THREE.BufferGeometry {
    const colours = new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 3), 3);
    const tint = new THREE.Color(colour);
    for (let index = 0; index < colours.count; index++) {
        colours.setXYZ(index, tint.r, tint.g, tint.b);
    }
    return geometry.setAttribute('color', colours);
}
