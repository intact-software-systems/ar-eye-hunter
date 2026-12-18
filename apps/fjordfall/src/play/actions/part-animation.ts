import type { AnimationAction } from '../../rules/rule-actions.ts';
import { step } from '../participant.ts';
import type { PlayObject } from '../play-object.ts';

interface AnimationChange {
    readonly name: string;
    readonly running: boolean;
}

export function controlAnimation(
    target: PlayObject,
    action: AnimationAction,
    tick: number
): AnimationChange | undefined {
    switch (action.kind) {
        case 'Switch on':
            return switchOn(target, action.name, tick);
        case 'Toggle animation': {
            const running = !target.animations.has(action.name);
            animate(target, action.name, { play: running, tick });
            return { name: target.item.name, running };
        }
        case 'Start animation':
            animate(target, action.name, { play: true, tick });
            return { name: target.item.name, running: true };
        case 'Stop animation':
            if (target.animations.delete(action.name)) {
                return { name: target.item.name, running: false };
            }
            break;
    }
}

function switchOn(target: PlayObject, name: string, tick: number): AnimationChange | undefined {
    const clip = target.item.parts?.find((part) => part.id === name)?.clip;
    if (!clip) {
        return;
    }
    const start = target.animations.get(name);
    if (
        start !== undefined && (clip.loop || (tick - start) * step * clip.speed < clip.duration * clip.repeat)
    ) {
        return;
    }
    animate(target, name, { play: true, tick });
    return { name: target.item.name, running: true };
}

export function animate(target: PlayObject, name: string, { play, tick }: { play: boolean; tick: number; }) {
    if (play) {
        target.animations.set(name, tick);
    }
    else {
        target.animations.delete(name);
    }
}
