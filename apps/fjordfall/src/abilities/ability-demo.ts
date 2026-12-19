import { createTestCourse } from '../play/create-test-course.ts';
import {
    idleInput,
    SoloPlay,
    type PlayFrame,
    type PlayInput
} from '../play/solo-play.ts';
import { eyeHeight } from '../play/visibility.ts';
import { computePreviewBounds, computePreviewDistance } from '../scene/camera/camera-fit.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { defaults, type Ability } from './ability.ts';
import type { MotionRecipe } from './recipes/motion-recipe.ts';

export type MotionDemo = MotionRecipe | { readonly kind: 'React'; };

const recipeControls: Record<MotionDemo['kind'], Ability | undefined> = {
    React: undefined,
    Swim: undefined,
    Fly: 'Fly',
    Companion: 'Follow',
    Vehicle: 'Drive',
    Walk: 'Move',
    Wander: undefined,
    'Living plant': undefined,
    Door: 'Open and close',
    Portal: 'Teleport',
    'Moving platform': 'Move'
};
function model(item: WorldObject) {
    const { swim, behavior, abilities, disabledRules, ...rest } = item;
    return { ...rest, rules: [] };
}

function demoInput(name: Ability | undefined, tick: number, item: WorldObject) {
    const input = { ...idleInput };
    if (item.behavior?.kind === 'React') {
        input.move = tick < 114 ? -1 : 1;
        return input;
    }
    if (tick < 24) {
        return input;
    }
    switch (name) {
        case 'Drive':
        case 'Float':
            input.move = tick < 126 ? 1 : 0;
            break;
        case 'Fly':
            input.lift = tick < 68 ? 1 : tick > 130 ? -1 : 0;
            break;
        case 'Follow':
            input.move = tick < 106 ? -1 : 0;
            break;
        case 'Teleport':
        case 'Bounce':
            input.move = tick < 61 ? 1 : 0;
            break;
        case 'Pick up':
            input.move = tick > 36 && tick < 88 ? -1 : 0;
            input.interact = tick === 24 || tick === 110;
            break;
        case 'Light up':
        case 'Open and close':
            input.interact = tick === 24 || tick === 130;
            break;
        case 'Play sound':
            input.interact = tick === 48;
    }
    return input;
}

export class AbilityDemo {
    readonly world: FjordWorld;
    private readonly session: SoloPlay;
    private readonly name: Ability | undefined;
    private elapsed = 0;
    private frame: PlayFrame;
    private readonly size;
    constructor(world: FjordWorld, source: WorldObject, choice: Ability | MotionDemo) {
        const name = typeof choice === 'string' ? choice : recipeControls[choice.kind];
        this.name = name;
        const settings = source.abilities ?? defaults;
        const { rideable, ...otherSettings } = settings;
        const item = typeof choice === 'string'
            ? { ...model(source), abilities: { ...(choice === 'Move' ? settings : otherSettings), enabled: [choice] } }
            : {
                ...model(source),
                ...(source.behavior ? { behavior: source.behavior } : {}),
                ...(source.abilities ? { abilities: source.abilities } : {})
            };
        const destination = world.objects.find((other) => other.id === settings.destination);
        const objects = name === 'Teleport' && destination ? [model(destination)] : [];
        this.world = createTestCourse({ ...world, objects }, item);
        this.size = computePreviewBounds(this.world.objects[0]);
        this.session = new SoloPlay(this.world, item.id, { mode: 'trial', test: name });
        this.frame = this.session.advance(0, idleInput);
    }
    get complete() {
        return this.frame.tick >= 210;
    }
    get result() {
        return this.session.trialSuccess;
    }
    advance(seconds: number, aspect = 1, steering?: PlayInput): PlayFrame {
        this.elapsed += Math.min(.1, seconds);
        const sounds: PlayFrame['sounds'][number][] = [];
        while ((steering || !this.complete) && this.elapsed >= 1 / 60) {
            this.elapsed -= 1 / 60;
            const input = steering && (this.name === 'Drive' || this.name === 'Fly')
                ? { ...steering }
                : demoInput(this.name, this.frame.tick, this.world.objects[0]);
            if (this.name === 'Move' && this.world.objects[0].abilities?.rideable) {
                input.interact = this.frame.tick === 0;
            }
            this.frame = this.session.advance(1 / 60, input);
            sounds.push(...this.frame.sounds);
        }
        return this.preview(aspect, sounds);
    }
    private preview(aspect: number, sounds: PlayFrame['sounds']): PlayFrame {
        const frame = this.frame;
        const actor = {
            id: 'demo',
            x: frame.camera.x,
            y: frame.camera.y - eyeHeight,
            z: frame.camera.z,
            yaw: frame.camera.yaw
        };
        const source = this.world.objects[0];
        const pose = frame.poses.find((p) => p.id === source.id) ?? { ...source, y: 0 };
        const subject = this.result === 'Teleport' ? actor : pose;
        const bottom = frame.occupied ? pose.y + this.size.bottom : Math.min(subject.y + this.size.bottom, actor.y);
        const top = frame.occupied
            ? bottom + this.size.height +
                (source.abilities?.rideable
                    ? 1.8
                    : this.name === 'Fly' || this.name === 'Drive'
                    ? Math.min(1.8, Math.max(this.size.width, this.size.height, this.size.depth) * .5)
                    : 0)
            : Math.max(subject.y + this.size.bottom + this.size.height, actor.y + 1.8);
        const centre = frame.occupied ? subject : { x: (subject.x + actor.x) / 2, z: (subject.z + actor.z) / 2 };
        const bounds = frame.occupied
            ? { ...this.size, height: top - bottom }
            : {
                width: Math.abs(subject.x - actor.x) + Math.max(this.size.width, .8),
                depth: Math.abs(subject.z - actor.z) + Math.max(this.size.depth, .8),
                height: top - bottom
            };
        const yaw = .7;
        const distance = computePreviewDistance(bounds, { yaw, elevation: .33, aspect });
        const camera = {
            x: centre.x + distance * Math.sin(yaw),
            z: centre.z + distance * Math.cos(yaw),
            y: (top + bottom) / 2 + distance * Math.tan(.33),
            yaw,
            pitch: -.33
        };
        return { ...frame, players: frame.occupied ? [] : [actor], camera, sounds };
    }
}
