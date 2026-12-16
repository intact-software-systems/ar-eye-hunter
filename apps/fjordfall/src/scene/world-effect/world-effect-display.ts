import * as THREE from 'three';

import type { ActiveWorldEffect } from '../../abilities/world-effect.ts';
import type { SoloFrame } from '../../play/solo-play.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import { groundLevel } from '../../terrain/voxel-world.ts';
import { disposeTree } from '../dispose-tree.ts';
import { ContactShadows, receivesContact } from '../landscape/contact-shadows.ts';
import type { CoveShore } from '../landscape/cove/add-shore.ts';
import type { FogLamps } from '../landscape/fog-lamps.ts';
import { EffectMarks } from './effect-marks.ts';
import { RainbowDeck } from './rainbow-deck.ts';
import { RainbowTrail } from './rainbow-trail.ts';

interface EffectView {
    readonly shore?: CoveShore;
    readonly terrain: Terrain | undefined;
    readonly level: number;
    readonly reduced: boolean;
}

const petals = [0xff7494, 0xfff6dc, 0xb398ff, 0xffac65];

export class WorldEffectDisplay extends THREE.Group {
    private readonly lamps: FogLamps;
    private readonly pool = new ContactShadows();
    private readonly marks = new EffectMarks();
    private readonly trail = new RainbowTrail();
    private active?: ActiveWorldEffect;
    private deck?: RainbowDeck;

    constructor(lamps: FogLamps) {
        super();
        this.lamps = lamps;
        this.pool.raycast = () => {};
        this.add(this.marks, this.pool);
        this.reset();
    }

    reset() {
        if (this.deck) {
            this.deck.removeFromParent();
            disposeTree(this.deck);
            this.deck = undefined;
        }
        this.visible = false;
        this.pool.visible = false;
        this.trail.reset();
        this.active = undefined;
    }

    draw(frame: Pick<SoloFrame, 'camera' | 'tick' | 'effect' | 'rainbowBridge' | 'poses'>, view: EffectView) {
        if (frame.rainbowBridge) {
            if (this.deck?.bridge !== frame.rainbowBridge) {
                this.reset();
                this.visible = true;
                this.marks.visible = false;
                this.deck = new RainbowDeck(frame.rainbowBridge, view.shore);
                this.add(this.deck);
            }
            return;
        }
        this.drawTimed(frame, view);
    }

    private drawTimed(frame: Pick<SoloFrame, 'camera' | 'tick' | 'effect' | 'poses'>, view: EffectView) {
        const { tick, effect, camera } = frame;
        if (!effect) {
            this.reset();
            return;
        }
        const pose = frame.poses.find((pose) => pose.id === effect.source);
        if (!pose || tick < effect.startTick || tick >= effect.endTick) {
            this.reset();
            return;
        }
        if (
            effect.source !== this.active?.source || effect.startTick !== this.active.startTick ||
            effect.kind !== this.active.kind
        ) {
            this.reset();
        }
        this.active = effect;
        this.visible = true;
        this.pool.visible = false;
        this.marks.visible = true;
        this.marks.count = 0;
        this.marks.position.set(pose.x, pose.y, pose.z);
        const seconds = view.reduced ? 2 : (tick - effect.startTick) / 60;
        const sparse = view.reduced || !view.level;
        const { radius } = effect;
        switch (effect.kind) {
            case 'Rainbow trail':
                this.trail.draw(this.marks, tick, { yaw: camera.yaw, level: view.level, reduced: view.reduced });
                break;
            case 'Rain':
                this.rain(seconds, sparse, radius);
                break;
            case 'Stars':
                this.stars(seconds, sparse, radius);
                break;
            case 'Open flowers':
                this.flowers(seconds, view, radius);
                break;
            case 'Warmth':
                this.lamps.lightDrawing(pose, '#ff9d42');
                this.warmth(seconds, view, radius);
                break;
            case 'Call companion':
                this.call(seconds, camera.yaw, sparse);
                break;
        }
        this.marks.finish();
    }

    private rain(seconds: number, sparse: boolean, radius: number) {
        const count = sparse ? 34 : 76;
        for (let i = 0; i < count; i++) {
            const angle = i * 2.4;
            const r = radius * (.24 + .63 * Math.sqrt(i / count));
            const fall = (i * .618 + seconds * 1.55) % 1;
            const x = r * Math.cos(angle) - fall * .22;
            const z = r * Math.sin(angle);
            const size = sparse ? .035 : .026;
            this.marks.tilt.z = -.08;
            this.marks.dot(i % 3 ? 0x64c9ff : 0xb6f7ff, [x, .15 + 3.25 * (1 - fall), z], [size, .15, size]);
        }
    }

    private stars(seconds: number, sparse: boolean, radius: number) {
        const count = sparse ? 11 : 21;
        for (let i = 0; i < count; i++) {
            const angle = i * 2.4 + seconds * .13;
            const r = radius * (.33 + .39 * (i * .617 % 1));
            const x = r * Math.sin(angle), z = r * Math.cos(angle);
            const y = .8 + (i * .389 % 1) * 2.05 + .13 * Math.sin(i + seconds * 2);
            const s = .14 + .048 * Math.sin(seconds * 3 + i * 7);
            const tint = i % 3 ? 0xffde67 : 0x91edff;
            this.marks.dot(tint, [x, y, z], [s * .21, s * 1.45, s * .21]);
            this.marks.dot(tint, [x, y, z], [s, s * .19, s * .19]);
            this.marks.dot(tint, [x, y, z], [s * .19, s * .19, s]);
            this.marks.dot(0xfffbe2, [x, y, z], [s * .36, s * .36, s * .36]);
        }
    }

    private warmth(seconds: number, view: EffectView, radius: number) {
        const source = this.marks.position;
        const floor = view.terrain ? groundLevel(view.terrain, source) : 0;
        if (Math.abs(floor - source.y) < radius) {
            this.pool.drawGlow(view.terrain, { x: source.x, y: floor, z: source.z }, radius);
        }
        const count = view.level && !view.reduced ? 28 : 13;
        for (let i = 0; i < count; i++) {
            const phase = (i * .618 + seconds * .35) % 1;
            const angle = 2.4 * i + phase * .2;
            const r = radius * (.29 + .42 * (i * .39 % 1));
            const size = .034 + .036 * Math.sin(phase * Math.PI);
            this.marks.dot(
                i % 3 ? 0xffb344 : 0xffec97,
                [r * Math.cos(angle), .14 + phase * 1.35, r * Math.sin(angle)],
                [
                    size,
                    size * 1.45,
                    size
                ]
            );
        }
    }

    private flowers(seconds: number, view: EffectView, radius: number) {
        const source = this.marks.position;
        const count = view.level && !view.reduced ? 15 : 8;
        for (let i = 0; i < count; i++) {
            const angle = i * 2.4;
            const r = radius * (.32 + .56 * (i * .61 % 1));
            const x = r * Math.cos(angle), z = r * Math.sin(angle);
            const point = { x: Math.floor(source.x + x), z: Math.floor(source.z + z) };
            const floor = view.terrain ? groundLevel(view.terrain, point) : 0;
            const y = floor - source.y;
            if (Math.abs(y) <= 1.5 && receivesContact(view.terrain, { ...point, y: floor })) {
                this.marks.dot(0x469747, [x, y + .16, z], [.026, .17, .026]);
                this.marks.tilt.z = .5;
                this.marks.dot(0x83ce5d, [x + .084, y + .15, z], [.14, .045, .063]);
                this.blossom([x, y + .34, z], i, seconds);
            }
        }
        if (!this.marks.count) {
            for (let i = 0; i < 5; i++) {
                this.blossom([1.6 * Math.sin(i * 1.26), 1.2, 1.6 * Math.cos(i * 1.26)], i, seconds);
            }
        }
    }

    private blossom([x, y, z]: readonly [number, number, number], index: number, seconds: number) {
        const opening = THREE.MathUtils.smoothstep(seconds - index * .065, 0, .68);
        const r = .038 + .118 * opening;
        const tint = petals[index % petals.length];
        for (let i = 0; i < 6; i++) {
            const angle = i * Math.PI / 3 + index;
            this.marks.tilt.set(0, angle, 1.25 - opening, 'YXZ');
            this.marks.dot(tint, [x + r * Math.cos(angle), y + .1 - .075 * opening, z - r * Math.sin(angle)], [
                .137,
                .058,
                .09
            ]);
        }
        this.marks.dot(0xffd145, [x, y + .062, z], [.104, .093, .104]);
    }

    private call(seconds: number, yaw: number, sparse: boolean) {
        const cos = Math.cos(yaw), sin = Math.sin(yaw);
        for (const side of [-1, 1]) {
            const y = 1.67 + .09 * Math.sin(seconds * 2 + side);
            for (const lobe of [-1, 1]) {
                const x = 1.28 * side + .105 * lobe;
                this.marks.tilt.set(0, yaw, -lobe * .6, 'YXZ');
                this.marks.dot(0xff6381, [x * cos, y, -x * sin], [.156, .289, .133]);
            }
        }
        const count = sparse ? 12 : 21;
        for (let i = 0; i < count; i++) {
            const angle = i * 2.4;
            const phase = (i * .618 + seconds * .38) % 1;
            const r = 3.5 - phase * 2.65;
            const size = .043 + .035 * Math.sin(phase * Math.PI);
            this.marks.dot(i % 2 ? 0xffb34b : 0xffdf81, [r * Math.cos(angle), .21 + phase * .61, r * Math.sin(angle)], [
                size,
                size,
                size
            ]);
        }
    }
}
