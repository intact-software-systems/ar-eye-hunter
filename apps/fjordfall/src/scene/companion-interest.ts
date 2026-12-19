import * as THREE from 'three';
import type { CompanionPersonality } from '../world/companion-choice.ts';

import type { PlayFrame, SoloFrame } from '../play/solo-play.ts';
import { creationFit } from './creations/creation-fit.ts';
import type { CreationMesh } from './creations/creation-mesh.ts';
import { hitsVisibleActor } from './hits-visible-actor.ts';
import { EffectMarks } from './world-effect/effect-marks.ts';

interface View {
    readonly scene: THREE.Scene;
    readonly objects: ReadonlyMap<string, CreationMesh>;
    readonly camera: THREE.PerspectiveCamera;
    readonly reduced: boolean;
    readonly busy?: boolean;
    readonly focus?: string;
}

interface Encounter {
    readonly friend: CreationMesh;
    readonly toy: CreationMesh;
    readonly to: THREE.Vector3;
    readonly tick: number;
}

interface Pause {
    readonly camera: PlayFrame['camera'];
    readonly friend: THREE.Vector3;
    readonly toy: THREE.Vector3;
    readonly id: string;
    readonly start: number;
    checkAt: number;
    peer?: string;
}

export interface Attention {
    readonly favourite?: string;
    readonly personality: CompanionPersonality;
    readonly inspect: (target?: string, peer?: string) => void;
}
export class InventionInterest extends EffectMarks {
    attention?: Attention;
    description?: string;
    private stop() {
        if (this.pause && this.seen.has(this.pause.id)) {
            this.attention?.inspect();
        }
        this.pause = undefined;
    }
    private readonly friend: string;
    private readonly neighbours: readonly string[];
    private readonly seen = new Set<string>();
    private pause?: Pause;

    constructor(friend: string, neighbours: readonly string[] = []) {
        super(neighbours.length ? 128 : 64);
        this.neighbours = neighbours;
        this.friend = friend;
        this.visible = false;
    }

    draw(frame: PlayFrame, view: View) {
        this.visible = false;
        this.description = undefined;
        const friend = view.objects.get(this.friend);
        if (!friend?.root.visible || view.busy || frame.game || frame.occupied || frame.prompt || frame.message) {
            this.stop();
            return;
        }
        const origin = friend.root.position;
        const candidate = this.nearest(frame, origin, view);
        if (!candidate) {
            this.stop();
            return;
        }
        const { toy, to } = candidate;
        const target = toy.root.position;
        const { camera, tick } = frame;
        const pause = this.pause;
        if (
            !pause || pause.id !== toy.item.id || tick < pause.start || moved(camera, pause.camera) ||
            (!this.seen.has(pause.id) && origin.distanceTo(pause.friend) > .02) || target.distanceTo(pause.toy) > .02
        ) {
            this.stop();
            if (!this.seen.has(toy.item.id)) {
                this.pause = {
                    camera,
                    friend: origin.clone(),
                    toy: target.clone(),
                    id: toy.item.id,
                    start: tick,
                    checkAt: tick
                };
            }
            return;
        }
        this.invite(pause, { friend, toy, to, tick }, view);
    }

    private invite(pause: Pause, encounter: Encounter, view: View) {
        const { friend, toy, tick } = encounter;
        const target = toy.root.position;
        const personality = this.attention?.personality;
        const delay = personality === 'Shy' ? 78 : personality === 'Brave' ? 22 : 39;
        const elapsed = tick - pause.start - delay;
        if (elapsed >= 180) {
            this.stop();
            return;
        }
        if (elapsed < 0) {
            return;
        }
        const from = pin(friend, view.camera);
        if (!from) {
            return;
        }
        if (tick >= pause.checkAt) {
            // Check both ends only after settling. Recheck for passing obstacles twice a second.
            if (!visible(toy, view) || !visible(friend, view)) {
                this.stop();
                return;
            }
            pause.checkAt = tick + 30;
            pause.peer = this.neighbours.find((id) => {
                const peer = view.objects.get(id);
                return peer && peer !== toy && peer.root.visible && peer.root.position.distanceTo(target) < 5 &&
                    pin(peer, view.camera) && visible(peer, view);
            });
        }
        if (!this.seen.has(toy.item.id)) {
            this.seen.add(toy.item.id);
            this.attention?.inspect(toy.item.id, pause.peer);
        }
        this.pointTo({ ...encounter, from, elapsed, peerId: pause.peer }, view);
    }

    private pointTo(
        { from, to, friend, toy, tick, elapsed, peerId }: Encounter & {
            from: THREE.Vector3;
            elapsed: number;
            peerId?: string;
        },
        view: View
    ) {
        this.visible = true;
        this.description = 'Your companion noticed ' + toy.item.name;
        if (friend.face) {
            const lookBack = this.attention && !view.reduced && elapsed > 120;
            friend.face.glance(lookBack ? view.camera.position.clone() : centre(toy), tick, view.reduced);
        }
        if (view.reduced && this.attention) {
            friend.root.rotation.z -= Math.sign(to.x - from.x) * .18;
        }
        if (!view.reduced) {
            const weight = Math.min(1, elapsed / 18, (180 - elapsed) / 18);
            const sway = this.attention?.personality === 'Playful' ? Math.sin(elapsed * .14) : 1;
            friend.root.rotation.z -= Math.sign(to.x - from.x) * weight * .29 * sway;
            friend.root.rotation.x += .12 * Math.sin(Math.min(elapsed / 22, 1) * Math.PI);
            friend.root.position.y += .012 * weight * Math.sin(elapsed * .08);
        }
        this.count = 0;
        point(this, { from, to: to.clone(), camera: view.camera });
        const peer = peerId && view.objects.get(peerId);
        if (peer && peer.root.visible && elapsed >= 36) {
            const start = pin(peer, view.camera);
            if (start) {
                this.description += ' with ' + peer.item.name;
                peer.face?.glance(centre(toy), tick, view.reduced);
                point(this, { from: start, to, camera: view.camera });
            }
        }
        this.finish();
    }

    private nearest(frame: SoloFrame, origin: THREE.Vector3, { objects, focus, camera }: View) {
        let best = 6;
        let nearest: { toy: CreationMesh; to: THREE.Vector3; } | undefined;
        for (const pose of frame.poses) {
            const lookingElsewhere = focus && focus !== this.friend && focus !== pose.id;
            if (pose.id === this.friend || (!this.attention && pose.animations.length) || lookingElsewhere) {
                continue;
            }
            const entry = objects.get(pose.id);
            if (
                !entry?.root.visible ||
                (pose.id !== this.attention?.favourite &&
                    !(this.attention && entry.item.travelDesign?.wings && !pose.travel?.flying) &&
                    !entry.item.parts?.some((part) => !part.whole && !part.hidden))
            ) {
                continue;
            }
            const range = origin.distanceTo(entry.root.position);
            const favourite = pose.id === this.attention?.favourite;
            const to = range < 6 && (favourite || range < best) && pin(entry, camera);
            if (to) {
                nearest = { toy: entry, to };
                best = favourite ? 0 : range;
            }
        }
        return nearest;
    }
}

function moved(a: PlayFrame['camera'], b: PlayFrame['camera']) {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > .02 ||
        Math.abs(a.yaw - b.yaw) > .02 || Math.abs(a.pitch - b.pitch) > .02;
}

export function pin(entry: CreationMesh, camera: THREE.PerspectiveCamera) {
    const { bounds } = creationFit(entry.root);
    const point = bounds.getCenter(new THREE.Vector3());
    point.y = bounds.max.y;
    entry.root.localToWorld(point).project(camera);
    if (Math.abs(point.x) < .93 && Math.abs(point.y) < .9 && Math.abs(point.z) < 1) {
        return point;
    }
}

function centre(entry: CreationMesh) {
    return entry.root.localToWorld(creationFit(entry.root).bounds.getCenter(new THREE.Vector3()));
}

export function visible(entry: CreationMesh, { camera, scene }: Pick<View, 'camera' | 'scene'>) {
    entry.root.updateMatrixWorld(true);
    const direction = centre(entry).sub(camera.position).normalize();
    return hitsVisibleActor(new THREE.Raycaster(camera.position, direction), scene, entry.root);
}

interface Arrow {
    readonly from: THREE.Vector3;
    readonly to: THREE.Vector3;
    readonly camera: THREE.PerspectiveCamera;
}

// Build the arrow in camera space at the depth of the two drawings. Terrain can still occlude it.
function point(marks: EffectMarks, { from, to, camera }: Arrow) {
    const mark = (point: THREE.Vector3, size: number, colour: number) => {
        point.unproject(camera);
        const radius = size * point.distanceTo(camera.position);
        marks.dot(colour, [point.x, point.y, point.z], [radius, radius, radius]);
        point.lerp(camera.position, -size);
        const rim = radius * 1.55;
        marks.dot(0x0b2036, [point.x, point.y, point.z], [rim, rim, rim]);
    };
    function chevron(tip: THREE.Vector3, dx: number, dy: number) {
        const length = Math.hypot(dx, dy) || 1;
        for (let i = -3; i <= 3; i++) {
            const p = tip.clone();
            p.x += (i * dy - Math.abs(i) * dx) * .014 / (length * camera.aspect);
            p.y -= (i * dx + Math.abs(i) * dy) * .014 / length;
            mark(p, .009, 0xffc040);
        }
    }
    const dx = (to.x - from.x) * camera.aspect;
    for (let i = 0; i <= 8; i++) {
        const t = i / 8;
        const p = from.clone().lerp(to, t);
        p.y += .09 + Math.sin(t * Math.PI) * .16;
        if (i === 2 || i === 6) {
            chevron(p, dx, to.y - from.y + Math.cos(t * Math.PI) * .16 * Math.PI);
        }
        else {
            mark(p, .008, 0xfff8cf);
        }
    }
    to.y += .02;
    chevron(to, 0, -1);
}
