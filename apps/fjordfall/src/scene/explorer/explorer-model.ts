import * as THREE from 'three';

import type { Explorer } from '../../controls/explorer/explorer.ts';
import type { ExplorerActivity } from '../../play/explorer-activity.ts';
import type { GesturePose } from '../../play/explorer-gesture.ts';
import { eyeHeight } from '../../play/visibility.ts';
import { createExplorerHead } from './create-explorer-head.ts';
import { dressExplorer } from './dress-explorer.ts';
import { coats } from './explorer-palette.ts';
import {
    parka,
    scarfTail,
    sleeve,
    trousers
} from './parka.ts';
import { walkingPose } from './walking-pose.ts';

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
        const reach = { High: 1.8, Low: .85, Auto: flying ? 1.5 : 1.2 }[grip ?? 'Auto'];
        for (const [index, leg] of this.legs.entries()) {
            this.arms[index].rotation.set(reach, 0, sides[index] * .12);
            leg.thigh.rotation.x = Math.PI / 2;
        }
    }

    private walk(
        context: ExplorerResponse | undefined,
        { time, walking }: { time: number; walking: boolean; },
        action: ReturnType<typeof sampleGesture>
    ) {
        const { wave, crouch, cheer } = action;
        this.figure.rotation.x = 0;
        this.figure.position.set(0, 0, 0);
        const stride = walkingPose({ time, walking, movement: this.movement, hip: this.hip, context, action });
        const { moving, glide, phase, swing, brace, bend, drop, gait, rise, armSwing, armSpread } = stride;
        this.torso.position.set(-wave, rise - drop + .26 * Math.sin(time * 2.6), -crouch);
        this.torso.rotation.y = swing * .09 * gait - wave * .12;
        this.head.rotation.set(
            -crouch * .16 + cheer * .28 - brace * .32,
            (context?.look ?? 0) - wave * .26,
            wave * .12
        );
        for (let i = 0; i < sides.length; i++) {
            const side = sides[i];
            const step = swing * side;
            this.arms[i].rotation.x = (glide ? -.25 : -step * armSwing) * gait + crouch * .95 + brace;
            this.arms[i].rotation.z = side * (armSpread * gait + action.armLift[i]);
            const { thigh, shin, boot } = this.legs[i];
            const angle = (glide ? -.24 : step * stride.footSwing) * gait;
            const leading = moving ? Math.max(0, Math.cos(phase) * side) : Number(side > 0);
            const tuck = context?.airborne ? 1 + side * .17 : context?.climbing ? .84 * leading : 0;
            // Equal leg segments fold in opposite directions so the sole stays level.
            thigh.rotation.x = angle + bend + tuck;
            shin.rotation.x = -2 * (bend + tuck);
            boot.rotation.x = bend + tuck;
            // The boot spans z = -5 to +4. Plant the lowest corner and lift the swinging foot.
            const heel = Math.sin(angle) * (angle > 0 ? 4 : -5);
            const lift = leading * stride.footLift;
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
