import {
    effectRadius,
    effectSeconds,
    type ActiveWorldEffect,
    type TimedEffectControl
} from '../../abilities/world-effect.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import { groundLevel } from '../../terrain/voxel-world.ts';
import { step } from '../participant.ts';
import type { PlayObject } from '../play-object.ts';
import type { PlayInput, SoloFrame } from '../solo-play.ts';
import { verticalFovDegrees } from '../visibility.ts';

export class WorldEffectSession {
    private active?: ActiveWorldEffect;

    private preview?: PlayObject;

    private readonly terrain: Terrain | undefined;
    constructor(preview: PlayObject | undefined, terrain: Terrain | undefined) {
        this.terrain = terrain;
        this.preview = preview;
    }

    get source() {
        return this.active?.source;
    }

    control(body: PlayObject | undefined, tick: number): TimedEffectControl | undefined {
        if (!body || body.broken || !body.item.worldEffect || body.item.worldEffect === 'Rainbow bridge') {
            return;
        }
        return {
            source: body.item.id,
            name: body.item.name,
            kind: body.item.worldEffect,
            active: !!this.active,
            seconds: this.active ? Math.ceil((this.active.endTick - tick) * step) : effectSeconds
        };
    }

    start(control: TimedEffectControl, tick: number) {
        this.active = {
            source: control.source,
            kind: control.kind,
            radius: effectRadius,
            startTick: tick,
            endTick: tick + Math.round(effectSeconds / step)
        };
    }

    stop() {
        this.active = undefined;
    }

    advance(tick: number, bodies: ReadonlyMap<string, PlayObject>) {
        if (!this.active) {
            return;
        }
        const source = bodies.get(this.active.source);
        if (tick >= this.active.endTick || !source || source.broken) {
            this.stop();
            return;
        }
        if (this.active.kind === 'Call companion') {
            return source;
        }
    }

    show(frame: SoloFrame, input: PlayInput): SoloFrame {
        if (this.preview) {
            if (
                input.move || input.turn || input.strafe || input.lift || input.lookX || input.lookY || input.camera ||
                input.interact || this.preview.broken
            ) {
                this.preview = undefined;
            }
            else {
                frame = { ...frame, camera: computeTrialCamera(this.preview, input.aspect, this.terrain) };
            }
        }
        const effect = this.active;
        if (!effect) {
            return frame;
        }
        if (!frame.poses.some((pose) => pose.id === effect.source)) {
            this.stop();
            return frame;
        }
        return { ...frame, effect };
    }
}

function computeTrialCamera(body: PlayObject, aspect: number, terrain: Terrain | undefined): SoloFrame['camera'] {
    const { x, z, width, depth } = body.box;
    const { height } = body.bounds;
    const halfSpan = Math.max(effectRadius * .8, width * .6, height * .68);
    const halfAngle = Math.atan(Math.tan(verticalFovDegrees * Math.PI / 360) * Math.min(1, Math.max(.3, aspect)));
    const distance = halfSpan / Math.sin(halfAngle) + depth * .5;
    const centre = body.elevation + body.bounds.y;
    let reach = Math.min(8, distance * .89);
    if (terrain) {
        for (let column = Math.floor(z) + 1; column <= z + reach; column++) {
            const rise = Math.sqrt(distance * distance - reach * reach);
            if (groundLevel(terrain, { x, z: column }) + .25 > centre + rise * (column - z) / reach) {
                reach = Math.max(0, column - z - .25);
                break;
            }
        }
    }
    const rise = Math.sqrt(distance * distance - reach * reach);
    return { x, y: centre + rise, z: z + reach, pitch: -Math.atan2(rise, reach), yaw: 0 };
}
