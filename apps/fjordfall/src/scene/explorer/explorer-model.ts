import * as THREE from 'three';

import type { Explorer } from '../../controls/explorer/explorer.ts';
import type { ExplorerGesture } from '../../play/explorer-gesture.ts';
import { eyeHeight } from '../../play/visibility.ts';
import { LandscapeBlocks } from '../landscape/landscape-blocks.ts';
import { createExplorerHead } from './explorer-head.ts';
import { gold, ice, ink, leather, wool } from './explorer-palette.ts';

const coats = { Teal: 0x169e99, Coral: 0xed5247, Violet: 0x935ad9, Gold: 0xf2a322, Navy: 0x334877 };
const sides = [-1, 1];

// Forty small blocks from the soles to the eyes, in every body shape.
const proportions = {
    Classic: { hip: 16, width: 1, head: 1 },
    Small: { hip: 13, width: 1.1, head: 1.14 },
    Tall: { hip: 20, width: .9, head: .9 }
};

export class ExplorerModel extends THREE.Group {
    private readonly torso = new THREE.Group();
    private readonly head: THREE.InstancedMesh;
    private readonly gaze: THREE.InstancedMesh;
    private readonly arms: THREE.InstancedMesh[] = [];
    private readonly legs: ReturnType<typeof trousers>[] = [];
    private readonly hip: number;
    private readonly movement: Explorer['movement'];
    private time = 0;
    private moving = false;

    constructor(design: Explorer) {
        super();
        const { hip, head, width } = proportions[design.body];
        this.hip = hip;
        this.movement = design.movement;
        const figure = new THREE.Group();
        figure.scale.setScalar(eyeHeight / 40);
        this.add(figure);
        figure.add(this.torso);
        const coat = coats[design.coat];
        const jacket = parka(design.gear, coat, hip);
        jacket.scale.x = width;
        this.torso.add(jacket);
        const { head: headMesh, gaze } = createExplorerHead(design, coat);
        this.head = headMesh;
        this.gaze = gaze;
        headMesh.position.y = 40;
        headMesh.scale.setScalar(head);
        this.torso.add(headMesh);
        for (const side of sides) {
            const arm = sleeve(coat, 31 - hip);
            arm.position.set(side * 7.7 * width, 30, 0);
            this.arms.push(arm);
            this.torso.add(arm);
            const leg = trousers(hip, coat);
            leg.thigh.position.set(side * 3, hip, 0);
            this.legs.push(leg);
            figure.add(leg.thigh);
        }
    }

    pose(seconds: number, walking: boolean, reduced: boolean) {
        this.time = reduced ? 0 : seconds;
        this.moving = walking && !reduced;
        this.animate();
    }

    gesture(name: ExplorerGesture, progress: number) {
        if (progress > 0 && progress < 1) {
            this.animate(name, progress);
        }
        else {
            this.animate();
        }
    }

    private animate(name?: ExplorerGesture, progress = 0) {
        const { time, moving } = this;
        const glide = moving && this.movement === 'Glide';
        const bounce = moving && this.movement === 'Bounce';
        const phase = time * (bounce ? 10 : 7.5);
        const swing = moving && !glide ? Math.sin(phase) : 0;
        const weight = Math.sin(Math.PI * progress) ** 2;
        // Lift in the first quarter, hold the shoulder high for two sweeps, then lower.
        const wave = name === 'Wave' ? THREE.MathUtils.smoothstep(Math.min(progress, 1 - progress), 0, .25) : 0;
        const crouch = name === 'Crouch' ? weight : 0;
        const cheer = name === 'Celebrate' ? weight : 0;
        const hop = name === 'Celebrate' ? Math.max(0, 1 - ((progress - .5) / .28) ** 2) : 0;
        const bend = crouch * .98 + (cheer - hop) * .9;
        const drop = (this.hip - 5) * (1 - Math.cos(bend));
        const gait = 1 - weight;
        const rise = (glide ? 2 + Math.sin(time * 3) : bounce ? 3 * swing ** 2 : 0) * gait + 5 * hop;
        this.gaze.scale.y = Math.min(1, .12 + Math.abs(time % 3.7 - 2.8) * 11);
        this.torso.position.set(-wave, rise - drop + .26 * Math.sin(time * 2.6), -crouch);
        this.torso.rotation.y = swing * .09 * gait - wave * .12;
        this.head.rotation.set(-crouch * .16 + cheer * .28, -wave * .26, wave * .12);
        for (let i = 0; i < sides.length; i++) {
            const side = sides[i];
            const step = swing * side;
            const greeting = side > 0 ? wave * (2.4 + .32 * Math.sin(progress * Math.PI * 8)) : 0;
            this.arms[i].rotation.x = (glide ? -.25 : -step * .55) * gait + crouch * .95;
            this.arms[i].rotation.z = side * ((glide ? 1.1 : bounce ? .3 : 0) * gait + cheer * 2.35 + greeting);
            const { thigh, shin, boot } = this.legs[i];
            const angle = (glide ? -.24 : step * .42) * gait;
            // Equal leg segments fold in opposite directions so the sole stays level.
            thigh.rotation.x = angle + bend;
            shin.rotation.x = -2 * bend;
            boot.rotation.x = bend;
            // The boot spans z = -5 to +4. Plant the lowest corner and lift the swinging foot.
            const heel = Math.sin(angle) * (angle > 0 ? 4 : -5);
            const lift = moving && !glide ? Math.max(0, Math.cos(phase) * sides[i]) * 1.4 : 0;
            thigh.position.y = rise + lift * gait + (this.hip - drop) * Math.cos(angle) + heel;
        }
    }
}

function parka(gear: Explorer['gear'], coat: number, hip: number) {
    const jacket = new LandscapeBlocks();
    jacket.add([0, (hip + 30) / 2, 0], [12, 34 - hip, 9], coat);
    jacket.add([0, (hip + 30) / 2, -4.6], [.6, 30 - hip, .5], ink);
    jacket.add([0, hip + 1, 0], [12.5, 2, 9.5], leather);
    jacket.add([0, hip + 1, -5], [3, 2.3, .8], gold);
    jacket.add([0, 32, 0], [13, 4, 11], wool);
    jacket.add([0, 30, 0], [13.4, 1.6, 11.5], 0xe84a33);
    jacket.add([-3, 27, -5.3], [3, 6, 1.4], 0xe84a33);
    jacket.add([-3, 25, -6], [3, 1, .5], wool);
    if (gear === 'Pack') {
        jacket.add([0, 24, 6.8], [11, 13, 5], leather);
        jacket.add([0, 28, 7], [11.5, 4, 6], 0xc77942);
        jacket.add([0, 26, 10], [2, 3, 1], gold);
    }
    for (const side of sides) {
        jacket.add([side * 5.8, 25, -4.5], [.5, 10, .6], ink);
        if (gear === 'Tank') {
            jacket.add([side * 2.9, 24, 7], [5, 13, 5], 0x3886ae);
            jacket.add([side * 2.9, 31, 7], [2, 2, 2], gold);
            jacket.add([side * 2.9, 22, 7], [5.3, 2, 5.3], ice);
        }
        if (gear === 'Tank' || gear === 'Pack') {
            jacket.add([side * 4.6, 26, -4.7], [1.4, 9, 1], gear === 'Pack' ? leather : ink);
            jacket.add([side * 4.6, 25, -5.3], [1.6, 1.4, .6], gear === 'Pack' ? gold : ice);
        }
    }
    return jacket.createMesh(null);
}

function sleeve(coat: number, length: number) {
    const arm = new LandscapeBlocks();
    arm.add([0, 2 - length / 2, 0], [4, length, 6], coat);
    arm.add([0, -1.5, 0], [4.2, 1.4, 6.2], wool);
    arm.add([0, -2.65, 0], [4.2, .7, 6.2], gold);
    arm.add([0, 3 - length, 0], [4.4, 2, 6.4], wool);
    arm.add([0, .2 - length, -.5], [4.3, 4, 6.2], ink);
    return arm.createMesh(null);
}

function trousers(hip: number, coat: number) {
    const length = (hip - 5) / 2;
    const segment = new LandscapeBlocks();
    segment.add([0, -length / 2, 0], [5, length + 1, 6], ink);
    const thigh = segment.createMesh(null);
    const shin = segment.createMesh(null);
    shin.position.y = -length;
    thigh.add(shin);
    const shoe = new LandscapeBlocks();
    shoe.add([0, 0, 0], [5.5, 2, 6.5], coat);
    shoe.add([0, -2.2, -.5], [5.6, 4, 8.5], leather);
    shoe.add([0, -4.4, -.5], [5.8, 1.2, 9], ink);
    const boot = shoe.createMesh(null);
    boot.position.y = -length;
    shin.add(boot);
    return { thigh, shin, boot };
}
