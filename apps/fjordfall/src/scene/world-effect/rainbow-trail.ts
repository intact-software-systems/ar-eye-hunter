import type * as THREE from 'three';

import type { EffectMarks } from './effect-marks.ts';

interface RainbowView {
    readonly level: number;
    readonly reduced: boolean;
    readonly yaw: number;
}

const bands = [0xff5663, 0xff933b, 0xffdf58, 0x69edaa, 0x59caff, 0xac82ff];

interface TrailPoint extends THREE.Vector3Like {
    readonly tick: number;
}

export class RainbowTrail {
    private readonly trail: TrailPoint[] = [];
    private previous?: TrailPoint;
    draw(marks: EffectMarks, tick: number, view: RainbowView) {
        const source = marks.position;
        const trail = this.advance(source, tick, view.reduced ? 0 : view.level ? 14 : 8);
        for (const point of trail) {
            const dx = point.x - source.x, dz = point.z - source.z, dy = point.y - source.y;
            const distance = Math.hypot(dx, dz, dy);
            if (distance > 3.45 || distance < .18) {
                continue;
            }
            const heading = Math.hypot(dx, dz) > .05 ? Math.atan2(dx, dz) : view.yaw;
            const size = .124 * (1 - (tick - point.tick) / 48);
            for (const side of [-1, 1]) {
                for (const [i, color] of bands.entries()) {
                    const spread = Math.min(
                        1.25 + distance * .34 + (.24 - i * .095),
                        Math.sqrt(3.76 ** 2 - distance ** 2)
                    );
                    const x = dx + side * spread * Math.cos(heading);
                    const z = dz - side * spread * Math.sin(heading);
                    marks.tilt.y = heading;
                    marks.dot(color, [x, dy + 2.28 - i * .16, z], [size, size * .91, size * 1.68]);
                }
            }
        }
        if (!marks.count) {
            this.arch(marks, view.yaw, view.level);
        }
    }

    private arch(marks: EffectMarks, yaw: number, level: number) {
        const segments = level ? 16 : 10;
        const cos = Math.cos(yaw), sin = Math.sin(yaw);
        for (const [i, color] of bands.entries()) {
            const radius = 2.42 - .138 * i;
            for (let j = 0; j < segments; j++) {
                const angle = (j + .5) * Math.PI / segments;
                const x = radius * Math.cos(angle);
                marks.tilt.set(0, yaw, angle, 'YXZ');
                marks.dot(color, [x * cos - .74 * sin, .78 + radius * Math.sin(angle), -x * sin - .74 * cos], [
                    .092,
                    radius * 1.95 / segments,
                    .096
                ]);
            }
        }
    }

    reset() {
        this.trail.length = 0;
        this.previous = undefined;
    }

    private advance(source: THREE.Vector3Like, tick: number, limit: number): readonly TrailPoint[] {
        const { x, y, z } = source;
        const { previous, trail } = this;
        const elapsed = previous ? tick - previous.tick : 0;
        // Match the maximum continuous movement accepted by the water wakes, including altitude here.
        if (
            !previous || elapsed >= 30 ||
            Math.hypot(x - previous.x, y - previous.y, z - previous.z) > .35 * elapsed
        ) {
            trail.length = 0;
        }
        else if (elapsed > 0) {
            const last = trail.at(-1);
            if (!last || Math.hypot(previous.x - last.x, previous.y - last.y, previous.z - last.z) > .25) {
                trail.push(previous);
            }
        }
        this.previous = { x, y, z, tick };
        while (trail.length > limit || (trail.length && tick - trail[0].tick >= 48)) {
            trail.shift();
        }
        return trail;
    }
}
