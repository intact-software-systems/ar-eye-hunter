import type * as THREE from 'three';

import type { PlayFrame } from '../../../play/solo-play.ts';
import { swimClearance } from '../../../play/swimming/swimming-space.ts';
import type { Terrain } from '../../../terrain/landscapes.ts';
import { cameraDepth } from '../../../terrain/swimming-water.ts';
import { supportAt } from '../../../terrain/voxel-world.ts';
import type { GroundPoint, WorldObject } from '../../../world/fjord-world.ts';
import {
    exposed,
    lifetime,
    WaterParticles,
    type Mark,
    type Wake
} from './water-particles.ts';

interface SwimDepth {
    readonly depth: number;
    readonly clearance: number | undefined;
}

interface Track {
    frame: number;
    pose: PlayFrame['poses'][number];
    tick: number;
    surface: number | undefined;
    readonly wake: Wake[];
    ring?: Mark;
}

export class WaterTrails {
    private readonly particles: WaterParticles;
    private readonly tracks = new Map<string, Track>();
    private readonly swimmers = new Map<string, number>();
    private frame = 0;
    private terrain?: Terrain;
    private pending?: string;
    private lastTick = -1;
    private level = -1;

    constructor(scene: THREE.Scene) {
        this.particles = new WaterParticles(scene);
    }

    show(items: readonly WorldObject[], terrain: Terrain | undefined) {
        this.terrain = terrain;
        this.clear();
        this.swimmers.clear();
        for (const item of items) {
            if (item.swim) {
                this.swimmers.set(item.id, swimClearance(item).height);
            }
        }
    }

    release(id: string) {
        this.pending = id;
    }

    private clear() {
        this.tracks.clear();
        this.pending = undefined;
        this.lastTick = -1;
        this.particles.startFrame(0);
    }

    configure(level: number, reduced: boolean) {
        const nextLevel = reduced ? 0 : level;
        if (nextLevel === this.level) {
            return;
        }
        if (this.lastTick >= 0) {
            this.clear();
        }
        this.level = nextLevel;
    }

    play(frame: PlayFrame, level: number, reduced: boolean) {
        this.configure(level, reduced);
        const terrain = this.terrain;
        if (!terrain || !this.level) {
            this.pending = undefined;
            return;
        }
        if (frame.tick < this.lastTick) {
            this.clear();
        }
        this.lastTick = frame.tick;
        this.frame++;
        this.particles.startFrame(frame.tick);
        for (const pose of frame.poses) {
            if (Math.hypot(pose.x - frame.camera.x, pose.z - frame.camera.z) <= 30) {
                this.advance(terrain, pose, frame.tick);
            }
        }
        for (const [id, track] of this.tracks) {
            if (track.frame !== this.frame) {
                this.tracks.delete(id);
            }
        }
        this.pending = undefined;
        this.particles.finishFrame();
    }

    private advance(terrain: Terrain, pose: PlayFrame['poses'][number], tick: number) {
        const clearance = this.swimmers.get(pose.id);
        const depth = clearance ? cameraDepth(terrain, pose) : 0;
        const previous = this.tracks.get(pose.id);
        const elapsed = previous ? tick - previous.tick : 0;
        const distance = previous ? Math.hypot(previous.pose.x - pose.x, previous.pose.z - pose.z) : 0;
        // Allow 16 m/s steering plus drift at 60 ticks/s. A longer jump resets the contact history.
        const reach = .35 * elapsed;
        const continuous = previous && elapsed < lifetime && distance <= reach &&
            (Math.hypot(distance, previous.pose.y - pose.y) <= reach ||
                supportedDrop(terrain, previous.pose, pose));
        const track: Track = continuous ? previous : { frame: this.frame, pose, tick, surface: undefined, wake: [] };
        const surface = continuous && !distance && pose.y === track.pose.y
            ? track.surface
            : resolveSurface(terrain, pose, { depth, clearance });
        if (surface !== undefined) {
            if (this.pending === pose.id || (continuous && track.surface === undefined && track.pose.y >= surface)) {
                track.ring = { x: pose.x, z: pose.z, y: surface, tick };
            }
            if (distance && track.surface === surface) {
                appendWake(track, pose, distance);
            }
        }
        track.frame = this.frame;
        track.tick = tick;
        track.pose = pose;
        track.surface = surface;
        this.tracks.set(pose.id, track);
        this.draw(terrain, track, depth);
    }

    private draw(terrain: Terrain, track: Track, depth: number) {
        const tick = this.lastTick;
        const strength = this.swimmers.has(track.pose.id) ? .55 : 1;
        if (this.particles.full) {
            return;
        }
        if (track.ring && tick - track.ring.tick >= lifetime) {
            track.ring = undefined;
        }
        while (track.wake.length && tick - track.wake[0].tick >= lifetime) {
            track.wake.shift();
        }
        if (track.ring) {
            this.particles.ring(terrain, track.ring);
        }
        for (const mark of track.wake) {
            this.particles.crest(terrain, mark, strength);
        }
        if (depth) {
            this.particles.bubbles(terrain, track.pose, depth);
        }
    }
}

function supportedDrop(world: Terrain, from: Track['pose'], to: Track['pose']) {
    return from.y === to.y + 1 &&
        supportAt({ world, point: from, feet: from.y }) === from.y &&
        supportAt({ world, point: to, feet: from.y }) === to.y;
}

function resolveSurface(terrain: Terrain, pose: PlayFrame['poses'][number], { depth, clearance }: SwimDepth) {
    if (clearance && depth > clearance) {
        return;
    }
    const y = Math.round(pose.y + depth);
    if (Math.abs(y - pose.y - depth) < .00001 && exposed(terrain, pose, y)) {
        return y;
    }
}

function appendWake(track: Track, pose: GroundPoint, distance: number) {
    const previous = track.pose;
    const last = track.wake.at(-1);
    if (track.surface === undefined || (last && Math.hypot(previous.x - last.x, previous.z - last.z) < .14)) {
        return;
    }
    if (track.wake.length === 16) {
        track.wake.shift();
    }
    track.wake.push({
        x: previous.x,
        z: previous.z,
        y: track.surface,
        tick: track.tick,
        dx: (pose.x - previous.x) / distance,
        dz: (pose.z - previous.z) / distance
    });
}
