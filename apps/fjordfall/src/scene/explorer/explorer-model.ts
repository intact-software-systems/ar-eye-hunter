import * as THREE from 'three';

import type { Explorer } from '../../controls/explorer/explorer.ts';
import type { ExplorerActivity } from '../../play/explorer-activity.ts';
import type { GesturePose } from '../../play/explorer-gesture.ts';
import { eyeHeight } from '../../play/visibility.ts';
import { LandscapeBlocks } from '../landscape/landscape-blocks.ts';
import { dressExplorer } from './explorer-clothing.ts';
import { createExplorerHead } from './explorer-head.ts';
import { coats, gold, ice, ink, leather, wool } from './explorer-palette.ts';

const sides = [-1, 1];

export interface ExplorerPose {
    readonly walking: boolean;
    readonly metres?: number;
    readonly reduced: boolean;
    readonly context?: ExplorerResponse;
    readonly gesture?: GesturePose;
}

export interface ExplorerResponse extends ExplorerActivity {
    readonly running: boolean;
    readonly climbing: boolean;
    readonly snow: boolean;
    readonly breeze: number;
}

// Forty small blocks from the soles to the eyes, in every body shape.
const proportions = {
    Classic: { hip: 16, width: 1, head: 1 },
    Small: { hip: 13, width: 1.1, head: 1.14 },
    Tall: { hip: 20, width: .9, head: .9 }
};

export class ExplorerModel extends THREE.Group {
    private readonly figure = new THREE.Group();
    private readonly torso = new THREE.Group();
    private readonly scarf = scarfTail();
    private readonly head: THREE.InstancedMesh;
    private readonly gaze: THREE.InstancedMesh;
    private readonly arms: THREE.InstancedMesh[] = [];
    private readonly legs: ReturnType<typeof trousers>[] = [];
    private readonly clothing?: ReturnType<typeof dressExplorer>;
    private readonly hip: number;
    private readonly movement: Explorer['movement'];

    constructor(design: Explorer) {
        super();
        const { hip, head, width } = proportions[design.body];
        this.hip = hip;
        this.movement = design.movement;
        const figure = this.figure;
        figure.scale.setScalar(eyeHeight / 40);
        this.add(figure);
        figure.add(this.torso);
        const coat = coats[design.coat];
        const { wear, gear } = design;
        const covered = wear?.Cape || wear?.Backpack;
        const jacket = parka(covered && (gear === 'Pack' || gear === 'Tank') ? 'None' : gear, coat, hip);
        jacket.scale.x = width;
        this.scarf.name = 'Scarf';
        this.scarf.position.set(-5.8 * width, 30, 5.5);
        this.torso.add(jacket, this.scarf);
        this.scarf.visible = !covered;
        const { head: headMesh, gaze } = createExplorerHead(
            wear?.Helmet || wear?.Hair ? { ...design, hair: 'Bare' } : design,
            coat
        );
        this.head = headMesh;
        this.gaze = gaze;
        headMesh.position.y = 40;
        headMesh.scale.setScalar(head);
        this.torso.add(headMesh);
        for (const side of sides) {
            const arm = sleeve(coat, 31 - hip);
            arm.name = 'Sleeve';
            arm.position.set(side * 7.7 * width, 30, 0);
            this.arms.push(arm);
            this.torso.add(arm);
            const leg = trousers(hip, coat);
            leg.thigh.position.set(side * 3, hip, 0);
            this.legs.push(leg);
            figure.add(leg.thigh);
        }
        if (wear) {
            this.clothing = dressExplorer(wear, {
                head: this.head,
                torso: this.torso,
                boots: this.legs.map((leg) => leg.boot)
            });
        }
        this.pose(0, { walking: false, reduced: true });
    }

    pose(
        seconds: number,
        options: ExplorerPose & { pilot?: 'Fly' | 'Drive'; grip?: 'Auto' | 'Low' | 'High'; }
    ) {
        const { walking, reduced, context, gesture } = options;
        const time = reduced ? 0 : seconds;
        this.clothing?.(time);
        const action = sampleGesture(gesture, reduced);
        const wind = context?.breeze ?? 0;
        this.scarf.rotation.set(-.72 - Math.abs(wind) * .45, 0, wind * (.9 + .15 * Math.sin(time * 5)));
        this.gaze.scale.y = Math.min(1, .12 + Math.abs(time % 3.7 - 2.8) * 11);
        if (options.pilot) {
            this.pilot(options.pilot === 'Fly', time, options.grip);
            return;
        }
        if (context?.swimming) {
            this.swim(context, time, action);
        }
        else {
            this.walk(context, { time, walking: walking && !reduced }, action);
        }
        if (context?.carrying) {
            // The left hand supports the drawing while the right rises from the same hold.
            const tilt = -this.figure.rotation.x;
            const hold = tilt + 1.36;
            this.arms[0].rotation.set(hold, 0, 0);
            this.arms[1].rotation.set(
                THREE.MathUtils.lerp(hold, tilt, action.wave + action.cheer),
                0,
                action.armLift[1]
            );
        }
    }

    private pilot(flying: boolean, time: number, grip?: 'Auto' | 'Low' | 'High') {
        const lean = flying ? -.27 : -.05;
        // Tilt the coat about the hips. Rest the backs of the boots on the roof.
        this.figure.position.set(0, (4 - this.hip) * this.figure.scale.y, 0);
        this.torso.rotation.x = lean;
        this.torso.position.set(0, this.hip * (1 - Math.cos(lean)), -this.hip * Math.sin(lean));
        this.head.rotation.x = -lean + .035 * Math.sin(time * 3);
        this.scarf.rotation.x = flying ? -1.45 + .1 * Math.sin(time * 8) : -.95;
        for (const [index, leg] of this.legs.entries()) {
            this.arms[index].rotation.set(
                grip === 'High' ? 1.8 : grip === 'Low' ? .85 : flying ? 1.5 : 1.2,
                0,
                sides[index] * .12
            );
            leg.thigh.rotation.x = Math.PI / 2;
        }
    }

    private walk(
        context: ExplorerResponse | undefined,
        { time, walking }: { time: number; walking: boolean; },
        action: ReturnType<typeof sampleGesture>
    ) {
        const { wave, weight, crouch, cheer, hop } = action;
        this.figure.rotation.x = 0;
        this.figure.position.set(0, 0, 0);
        const moving = walking && !context?.riding && !context?.airborne;
        const glide = moving && this.movement === 'Glide';
        const bounce = moving && this.movement === 'Bounce';
        const phase = time * (context?.running ? 13 : bounce ? 10 : 7.5);
        const swing = moving && !glide ? Math.sin(phase) : 0;
        const brace = context?.riding ? .58 : context?.snow ? .25 : 0;
        const bend = crouch * .98 + (cheer - hop) * .9 + brace;
        const drop = (this.hip - 5) * (1 - Math.cos(bend));
        const gait = 1 - weight;
        const hover = 2 + Math.sin(time * (context?.running ? 5 : 3));
        const rise = (glide ? hover : bounce ? 3 * swing ** 2 : 0) * gait + 5 * hop;
        this.torso.position.set(-wave, rise - drop + .26 * Math.sin(time * 2.6), -crouch);
        this.torso.rotation.y = swing * .09 * gait - wave * .12;
        this.head.rotation.set(
            -crouch * .16 + cheer * .28 - brace * .32,
            (context?.look ?? 0) - wave * .26,
            wave * .12
        );
        const armSwing = context?.running ? .98 : .55;
        const spread = context?.airborne ? 1.2 : context?.riding ? .65 : context?.running ? .24 : 0;
        for (let i = 0; i < sides.length; i++) {
            const side = sides[i];
            const step = swing * side;
            this.arms[i].rotation.x = (glide ? -.25 : -step * armSwing) * gait + crouch * .95 + brace;
            this.arms[i].rotation.z = side * ((glide ? 1.1 : bounce ? .3 : spread) * gait + action.armLift[i]);
            const { thigh, shin, boot } = this.legs[i];
            const angle = (glide ? -.24 : step * (context?.running ? .62 : .42)) * gait;
            const leading = moving ? Math.max(0, Math.cos(phase) * side) : Number(side > 0);
            const tuck = context?.airborne ? 1 + side * .17 : context?.climbing ? .84 * leading : 0;
            // Equal leg segments fold in opposite directions so the sole stays level.
            thigh.rotation.x = angle + bend + tuck;
            shin.rotation.x = -2 * (bend + tuck);
            boot.rotation.x = bend + tuck;
            // The boot spans z = -5 to +4. Plant the lowest corner and lift the swinging foot.
            const heel = Math.sin(angle) * (angle > 0 ? 4 : -5);
            const lift = moving && !glide ? leading * (context?.running ? 3 : 1.4) : 0;
            thigh.position.y = rise + lift * gait + (this.hip - drop) * Math.cos(angle) + heel;
        }
    }

    private swim({ diving, look }: ExplorerResponse, time: number, action: ReturnType<typeof sampleGesture>) {
        const { wave, cheer, crouch } = action;
        // Lean forward about the collar, with the face above water and feet trailing behind.
        const tilt = 1.16;
        const unit = this.figure.scale.y;
        this.figure.rotation.x = -tilt;
        this.figure.position.set(
            0,
            (diving ? 1.15 : -.08 * crouch) - 30 * Math.cos(tilt) * unit,
            24 * Math.sin(tilt) * unit
        );
        this.torso.position.set(0, 0, 0);
        this.torso.rotation.y = 0;
        this.head.rotation.set(tilt - .08 * crouch + .12 * cheer, look - wave * .26, wave * .12);
        this.scarf.rotation.set(-.32, 0, 0);
        const stroke = time * 4;
        for (let i = 0; i < sides.length; i++) {
            const side = sides[i];
            const pull = side * Math.cos(stroke);
            const raise = side > 0 ? wave + cheer : cheer;
            const spread = .35 + .6 * Math.sin(stroke) ** 2;
            this.arms[i].rotation.x = THREE.MathUtils.lerp(1.6 + pull * 1.18, tilt, raise);
            this.arms[i].rotation.z = side * (spread * (1 - raise) + action.armLift[i]);
            const { thigh, shin, boot } = this.legs[i];
            thigh.position.y = this.hip;
            thigh.rotation.x = .25 * side * Math.cos(stroke * 2);
            shin.rotation.x = -.28 + .2 * side * Math.sin(stroke * 2);
            boot.rotation.x = -.33;
        }
    }
}

export function sampleGesture(gesture: GesturePose | undefined, reduced: boolean) {
    const name = gesture?.name;
    const active = gesture && gesture.progress > 0 && gesture.progress < 1;
    const progress = active ? (reduced ? .5 : gesture.progress) : 0;
    const weight = Math.sin(Math.PI * progress) ** 2;
    // Lift in the first quarter, hold the shoulder high for two sweeps, then lower.
    const wave = name === 'Wave' ? THREE.MathUtils.smoothstep(Math.min(progress, 1 - progress), 0, .25) : 0;
    const crouch = name === 'Crouch' ? weight : 0;
    const cheer = name === 'Celebrate' ? weight : 0;
    const hop = name === 'Celebrate' ? Math.max(0, 1 - ((progress - .5) / .28) ** 2) : 0;
    const greeting = wave * (2.4 + .32 * Math.sin(progress * Math.PI * 8));
    const lift = cheer * 2.35;
    return { progress, weight, wave, crouch, cheer, hop, armLift: [lift, lift + greeting] };
}

function scarfTail() {
    const tail = new LandscapeBlocks();
    tail.add([0, -6, 0], [3, 12, 1.2], 0xe84a33);
    tail.add([0, -10, 0], [3.1, 1.2, 1.3], wool);
    return tail.createMesh(null);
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
