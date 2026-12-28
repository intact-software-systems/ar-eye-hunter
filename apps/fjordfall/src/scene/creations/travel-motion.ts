import * as THREE from 'three';

import type { SoloFrame } from '../../play/solo-play.ts';
import type { MountedTravelParts } from './mounted-travel-parts.ts';

export class TravelMotion {
    private previous?: SoloFrame['poses'][number];
    private glide = 0;
    steer = 0;
    folded = 0;
    private wingTick?: number;

    sample({ pose, travel, tick, reduced = false, turn = 0 }: MountedTravelParts.PoseInput, dual: boolean) {
        const folded = (dual || !!travel) && !travel?.flying;
        const elapsed = this.wingTick === undefined ? 12 : tick - this.wingTick;
        const step = reduced || !travel || elapsed < 0 ? 1 : elapsed / 12;
        this.folded = THREE.MathUtils.clamp(this.folded + (folded ? step : -step), 0, 1);
        this.track(!reduced && travel ? pose : undefined, elapsed);
        this.wingTick = travel && !reduced ? tick : undefined;
        const open = 1 - this.folded;
        // Trade some flap for bank so both tips stay inside the fitted wingspan.
        const bank = reduced ? 0 : THREE.MathUtils.degToRad(turn * .4) * open;
        const lift = !reduced && travel
            ? .08 +
                open *
                    (.34 - .17 * this.glide + (.34 - Math.abs(bank)) * Math.sin(tick * Math.PI / 18) * (1 - this.glide))
            : .08;
        return { bank, lift };
    }

    private track(pose: SoloFrame['poses'][number] | undefined, elapsed: number) {
        const last = this.previous;
        this.previous = pose;
        if (!pose?.travel || !last?.travel || elapsed < 0 || elapsed > 18) {
            this.glide = this.steer = 0;
            return;
        }
        if (elapsed === 0) {
            return;
        }
        const delta = pose.yaw - last.yaw;
        const angle = Math.atan2(Math.sin(delta), Math.cos(delta));
        const speed = Math.hypot(pose.x - last.x, pose.z - last.z) * 60 / elapsed;
        const level = pose.travel.flying && last.travel.flying && speed > 1 && speed < 20 &&
            Math.abs(pose.y - last.y) < .012 * elapsed && Math.abs(angle) < .015 * elapsed;
        this.glide = THREE.MathUtils.clamp(this.glide + (level ? elapsed / 36 : -elapsed / 10), 0, 1);
        const distance = pose.travel.metres - last.travel.metres;
        this.steer = !pose.travel.flying && Math.abs(distance) > .0001
            ? THREE.MathUtils.clamp(angle / distance, -.35, .35)
            : 0;
    }
}
