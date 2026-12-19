import type { CompanionPersonality } from '../world/companion-choice.ts';
import type { GroundPoint } from '../world/fjord-world.ts';
import type { FavouriteExchange } from '../world/trick-preference.ts';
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
    readonly neighbours?: readonly { readonly id: string; readonly watching: boolean; }[];
    readonly ride?: GroundPoint;
    readonly focus?: string;
    readonly id: string;
    readonly start: number;
    readonly exchange?: FavouriteExchange;
    readonly reaction: LifeReaction;
    readonly answer?: { readonly id: string; readonly reaction: LifeReaction; readonly together: LifeReaction; };
}

export const reactionTicks = 120;
const replyStart = 60;
const togetherStart = replyStart + reactionTicks;
export const meetingTicks = togetherStart + reactionTicks;

export function meetingFocus(meeting: CompanionGesture, actor: string, tick: number) {
    const { id, answer, focus, start } = meeting;
    if (meeting.neighbours?.some((guest) => guest.id === actor)) {
        return answer?.id;
    }
    if (!answer || (actor !== id && actor !== answer.id)) {
        return;
    }
    if (focus && tick - start < replyStart) {
        return focus;
    }
    return actor === id ? answer.id : id;
}

interface ReactionFrame {
    readonly tick: number;
    readonly still?: boolean;
    readonly weight?: number;
}

function perform(exchange: FavouriteExchange, elapsed: number, { still, weight = 1 }: ReactionFrame) {
    const { moves } = exchange.trick;
    const index = still ? .5 : elapsed / togetherStart * moves.length;
    const move = moves[Math.floor(index)];
    const t = still && move !== 'Hop' ? .125 : index % 1;
    const hop = move === 'Hop';
    const mass = Math.sqrt(Math.max(.6, Math.min(3, weight)));
    const dip = t < .17
        ? .16 * Math.sin(Math.PI * t / .17)
        : t > .81 && t < .96
        ? .14 * mass * Math.sin(Math.PI * (t - .81) / .15)
        : 0;
    return {
        lift: hop && t > .17 && t < .81 ? .38 * Math.sin(Math.PI * (t - .17) / .64) ** 2 / mass : 0,
        turn: move === 'Spin' ? 2 * Math.PI * t : 0,
        tilt: move === 'Wiggle' ? .32 * Math.sin(4 * Math.PI * t) : 0,
        nod: hop ? dip : 0
    };
}

export function reactionAtTick(gesture: CompanionGesture, id: string, frame: ReactionFrame) {
    const { tick, still } = frame;
    const { answer, exchange } = gesture;
    const elapsed = tick - gesture.start;
    if (elapsed < 0 || elapsed >= meetingTicks) {
        return;
    }
    if (id !== gesture.id && id !== answer?.id) {
        if (exchange && elapsed < togetherStart && gesture.neighbours?.some((g) => g.id === id && !g.watching)) {
            return perform(exchange, elapsed, frame);
        }
        return;
    }
    const responding = answer && id === answer.id;
    const reaction = responding ? answer.reaction : gesture.reaction;
    if (exchange) {
        const performing = id === (exchange.resident ? answer?.id : gesture.id);
        if (exchange.echo) {
            const local = elapsed - (responding ? replyStart : 0);
            return local >= 0 && local < togetherStart ? perform(exchange, local, frame) : undefined;
        }
        if (elapsed < togetherStart) {
            return performing || exchange.duet ? perform(exchange, elapsed, frame) : undefined;
        }
        return performing ? undefined : response(reaction, still ? .32 : (elapsed - togetherStart) / reactionTicks);
    }
    if (answer && elapsed >= togetherStart) {
        return response(answer.together, (elapsed - togetherStart) / reactionTicks);
    }
    return response(reaction, (elapsed - (responding ? replyStart : 0)) / reactionTicks);
}

function response(reaction: LifeReaction, progress: number) {
    if (progress < 0 || progress >= 1) {
        return;
    }
    const pose = computeLifePose(reaction, progress, false);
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
