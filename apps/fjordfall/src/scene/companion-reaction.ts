import type { CompanionPersonality } from '../world/companion-choice.ts';
import { computeLifePose, type LifeReaction } from './life-performance.ts';

export type Encounter = 'Home' | 'Resident' | 'Adventure' | 'Visit' | 'Waiting' | 'NoSpace';

export function companionReaction(personality: CompanionPersonality, occasion: Encounter): LifeReaction {
    switch (personality) {
        case 'Curious':
            return occasion === 'Resident' ? 'Bounce' : 'Look';
        case 'Playful':
            return occasion === 'Resident' ? 'Proud' : 'Bounce';
        case 'Brave':
            return occasion === 'Resident' ? 'Look' : 'Proud';
        case 'Shy':
            return occasion === 'Waiting' ? 'Look' : 'Peek';
    }
}

export interface CompanionGesture {
    readonly id: string;
    readonly start: number;
    readonly reaction: LifeReaction;
}

export function reactionAtTick(gesture: CompanionGesture, id: string, tick: number) {
    const progress = (tick - gesture.start) / 120;
    if (id !== gesture.id || progress < 0 || progress >= 1) {
        return;
    }
    const pose = computeLifePose(gesture.reaction, progress, false);
    return {
        lift: Math.max(0, pose.lift) * .45,
        turn: (pose.yaw - .18) * .65,
        tilt: pose.roll * .6,
        nod: (pose.pitch - .12) * .5
    };
}

interface CompanionLocation {
    readonly travelling: boolean;
    readonly waiting: boolean;
    readonly present: boolean;
    readonly adventure: boolean;
    readonly resident: boolean;
    readonly here: boolean;
}

export function companionEncounter(location: CompanionLocation): Encounter {
    if (!location.travelling) {
        return 'Home';
    }
    if (location.waiting) {
        return 'Waiting';
    }
    if (!location.present) {
        return 'NoSpace';
    }
    if (location.adventure) {
        return 'Adventure';
    }
    if (location.resident) {
        return 'Resident';
    }
    return location.here ? 'Home' : 'Visit';
}
