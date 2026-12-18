import type { Terrain } from '../terrain/landscapes.ts';
import { cameraDepth } from '../terrain/swimming-water.ts';
import { groundLevel } from '../terrain/voxel-world.ts';
import type { Participant } from './participant.ts';
import type { PlayObject } from './play-object.ts';
import type { PlayFrame, PlayInput, SoloFrame } from './solo-play.ts';
import type { SwimmerView } from './swimming/swimmer-view.ts';
import { computeChaseOffset } from './travel/compute-chase-offset.ts';
import { verticalFovDegrees, type Point } from './visibility.ts';

export type TripShot =
    | 'Steady'
    | 'Drive'
    | 'Bank'
    | 'Dive'
    | 'Companion'
    | 'Arrival'
    | 'Awakening'
    | 'Takeoff'
    | 'Surface'
    | 'Welcome';

export function isReveal(shot: TripShot) {
    return shot === 'Arrival' || shot === 'Awakening' || shot === 'Takeoff' || shot === 'Surface' || shot === 'Welcome';
}

interface Portrait {
    readonly subject: PlayObject;
    readonly reveal: number | undefined;
}

interface ChaseShot {
    readonly origin: Point;
    readonly subject: PlayObject | undefined;
    readonly distance: number;
    readonly yaw: number;
    readonly slope: number;
    readonly pitch: number;
}

const revealSeconds = 2.6;

export namespace TripCamera {
    export interface Playback {
        readonly frame: PlayFrame;
        readonly sample: PlayInput;
        readonly view: SwimmerView | 'Fly' | undefined;
        readonly elapsed: number;
        readonly reduced: boolean;
        readonly cancel: boolean;
    }

    export interface Scene {
        readonly player: Participant | undefined;
        readonly objects: readonly PlayObject[];
        readonly companion: PlayObject | undefined;
        readonly terrain: Terrain | undefined;
    }
}

export class TripCamera {
    private options: readonly TripShot[] = [];
    get available() {
        return this.options;
    }

    private selected: TripShot = 'Steady';
    private awakeningId?: string;
    private seconds = 0;
    private roll = 0;
    private height?: number;

    get shot() {
        return this.selected;
    }

    select(shot: TripShot, awakeningId?: string) {
        this.selected = shot;
        this.awakeningId = awakeningId;
        this.seconds = 0;
        this.roll = 0;
        this.height = undefined;
    }

    present(playback: TripCamera.Playback, scene: TripCamera.Scene): SoloFrame {
        const { frame, sample, elapsed, reduced, cancel } = playback;
        this.options = resolveTripShots(playback, scene);
        if (this.selected === 'Steady') {
            return frame;
        }
        this.seconds += elapsed;
        const reveal = isReveal(this.selected);
        if (
            reduced || !this.options.includes(this.selected) || sample.camera ||
            (reveal && (cancel || hasAction(sample) || this.seconds >= revealSeconds))
        ) {
            this.select('Steady');
            return frame;
        }
        const camera = this.compose(playback, scene);
        if (!camera) {
            this.select('Steady');
            return frame;
        }
        if (playback.view === 'Fly' && this.selected === 'Dive') {
            return { ...frame, camera, depth: scene.terrain ? cameraDepth(scene.terrain, camera) : 0 };
        }
        return { ...frame, camera };
    }

    private compose(playback: TripCamera.Playback, scene: TripCamera.Scene) {
        const { sample, view, frame, elapsed } = playback;
        const { player } = scene;
        const driver = player?.driver;
        if (this.selected === 'Bank') {
            const turn = Math.max(
                -1,
                Math.min(1, sample.strafe + sample.turn + sample.lookX / Math.max(1 / 60, elapsed) * .2)
            );
            this.roll += (-.085 * turn - this.roll) * (1 - Math.exp(-elapsed * 6));
            return { ...frame.camera, roll: this.roll };
        }
        if ((this.selected === 'Dive' || this.selected === 'Surface') && view) {
            return this.dive(playback, scene, view);
        }
        if (this.selected === 'Drive' && driver) {
            return computeLowDrive(frame, scene, driver);
        }
        const progress = this.seconds / revealSeconds;
        if (this.selected === 'Arrival') {
            return computeArrival(playback, scene, progress);
        }
        const subject = this.selected === 'Takeoff'
            ? driver
            : this.selected === 'Companion' || this.selected === 'Welcome'
            ? scene.companion
            : scene.objects.find((body) => body.item.id === this.awakeningId);
        if (subject && frame.poses.some((pose) => pose.id === subject.item.id)) {
            return computePortrait(playback, scene, {
                subject,
                reveal: isReveal(this.selected) ? progress : undefined
            });
        }
    }

    private dive(playback: TripCamera.Playback, scene: TripCamera.Scene, view: SwimmerView | 'Fly') {
        const { frame, elapsed } = playback;
        const { camera } = frame;
        if (view === 'Fly') {
            const previous = this.height ?? camera.y;
            const floor = scene.terrain ? groundLevel(scene.terrain, camera, true) : 0;
            this.height = Math.max(floor + .25, previous + (camera.y - previous) * (1 - Math.exp(-elapsed * 5)));
            return { ...camera, y: this.height };
        }
        const subject = scene.objects.find((body) => body.item.id === view.id);
        if (!subject?.item.swim || subject.broken) {
            return;
        }
        const origin = computeSubjectCenter(subject);
        const distance = Math.hypot(camera.x - origin.x, camera.z - origin.z);
        const progress = smooth(Math.min(1, this.seconds / 1.6));
        const rise = this.selected === 'Surface'
            ? (Math.max(.4, camera.y) - origin.y) * progress
            : (camera.y - origin.y) * (1 - progress);
        return computeChase(scene, {
            subject,
            origin,
            distance,
            yaw: camera.yaw,
            slope: rise / distance,
            pitch: -Math.atan2(rise, distance)
        });
    }
}

function resolveTripShots(
    { view, frame }: TripCamera.Playback,
    { player, companion }: TripCamera.Scene
): readonly TripShot[] {
    if (view) {
        return view === 'Fly' ? ['Bank', 'Dive'] : ['Dive', 'Surface'];
    }
    if (!player) {
        return [];
    }
    if (!frame.occupied) {
        return companion ? ['Arrival', 'Awakening', 'Companion', 'Welcome'] : ['Arrival', 'Awakening'];
    }
    const driver = player.driver;
    if (!player.thirdPerson || player.mounted || !driver) {
        return [];
    }
    const shots: TripShot[] = [];
    const abilities = driver.item.abilities?.enabled;
    if (abilities?.includes('Drive') && !driver.flying) {
        shots.push('Drive');
    }
    if (abilities?.includes('Fly')) {
        shots.push('Bank');
        if (driver.flying) {
            shots.push('Takeoff');
        }
    }
    return shots;
}

function hasAction(sample: PlayInput) {
    return !!(sample.move || sample.turn || sample.strafe || sample.lift || sample.lookX || sample.lookY ||
        sample.interact || sample.honk || sample.lights);
}

function smooth(progress: number) {
    return progress * progress * (3 - 2 * progress);
}

function computeSubjectCenter(body: PlayObject): Point {
    return { x: body.box.x, y: body.elevation + body.bounds.y, z: body.box.z };
}

function computeLowDrive(frame: PlayFrame, scene: TripCamera.Scene, driver: PlayObject) {
    const { camera } = frame;
    const origin = computeSubjectCenter(driver);
    const distance = Math.hypot(camera.x - origin.x, camera.z - origin.z);
    const shot = computeChase(scene, {
        subject: driver,
        origin: { ...origin, y: Math.max(origin.y, driver.elevation + .35) },
        distance,
        yaw: camera.yaw,
        slope: .07,
        pitch: camera.pitch + .32
    });
    if (
        !shot ||
        Math.hypot(shot.x - origin.x, shot.z - origin.z) < Math.hypot(driver.box.width, driver.box.depth) / 2 + .25
    ) {
        return camera;
    }
    return shot;
}

function computeArrival({ frame: { camera }, sample }: TripCamera.Playback, scene: TripCamera.Scene, progress: number) {
    // A narrow lens needs more distance and more time near the top of the arc.
    const width = Math.max(.45, Math.min(1, sample.aspect));
    const lift = 1 - (Math.cos(progress * Math.PI) ** 2) ** (1 / width);
    return computeChase(scene, {
        origin: camera,
        subject: undefined,
        yaw: camera.yaw,
        distance: lift * 3.5 / width,
        slope: .8,
        pitch: camera.pitch - lift * .24
    }) ?? camera;
}

function computePortrait(playback: TripCamera.Playback, scene: TripCamera.Scene, { subject, reveal }: Portrait) {
    const { frame, sample } = playback;
    const { width, height, depth } = subject.travelSize ?? subject.bounds;
    const tangent = Math.tan(verticalFovDegrees * Math.PI / 360) * Math.max(.25, Math.min(1, sample.aspect));
    const radius = Math.hypot(width, height, depth) / 2;
    const distance = Math.max(2.6, radius + radius / (.85 * tangent));
    const sweep = reveal === undefined ? 0 : .55 * (1 - smooth(reveal));
    const yaw = frame.camera.yaw + sweep;
    const slope = .24 + .35 * sweep;
    const origin = computeSubjectCenter(subject);
    const portrait = computeChase(scene, {
        origin,
        subject,
        yaw,
        distance,
        slope,
        pitch: -Math.atan(slope)
    });
    if (portrait && Math.hypot(portrait.x - origin.x, portrait.z - origin.z) > radius + .15) {
        return portrait;
    }
}

function computeChase(scene: TripCamera.Scene, shot: ChaseShot): PlayFrame['camera'] | undefined {
    const { origin, yaw, slope, pitch } = shot;
    const offset = computeChaseOffset({ ...shot, continuous: true, terrain: scene.terrain, objects: scene.objects });
    if (offset <= 0) {
        return;
    }
    return {
        x: origin.x + Math.sin(yaw) * offset,
        y: origin.y + slope * offset,
        z: origin.z + Math.cos(yaw) * offset,
        yaw,
        pitch
    };
}
