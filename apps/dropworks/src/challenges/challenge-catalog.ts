import type { BoardStroke } from '../drawing/ink.ts';
import { BreakfastShift } from './breakfast-shift.ts';
import type { ChallengeWorld } from './challenge-world.ts';
import { DrawbridgePhysics } from './drawbridge-physics.ts';
import { NightTrain } from './night-train.ts';
import { resolvePostcardLayout } from './postcard-layout.ts';
import type {
    PostcardLayout,
    PostcardResult,
    PostcardScene
} from './postcard-layout.ts';
import {
    Beacon,
    Belfry,
    Orchard
} from './postcard-worlds.ts';
import { PotteryShop } from './pottery-shop.ts';

export type FixedChallengeKey = 'drawbridge' | 'train' | 'breakfast' | 'pottery';

interface ChallengeText {
    readonly title: string;
    readonly objective: string;
    readonly hint: string;
}

export interface FixedChallenge extends ChallengeText {
    readonly kind: 'fixed';
    readonly World: new(strokes: readonly BoardStroke[]) => ChallengeWorld;
    /** Player-facing message for each result its world can report. */
    readonly results: Readonly<Record<string, string>>;
}

interface PostcardDefinition<Scene extends PostcardScene> extends ChallengeText {
    readonly World: new(strokes: readonly BoardStroke[], layout: PostcardLayout) => ChallengeWorld;
    readonly results: Readonly<Record<PostcardResult<Scene>, string>>;
}

export interface PostcardChallenge extends ChallengeText {
    readonly kind: 'postcard';
    readonly layout: PostcardLayout;
    readonly World: new(strokes: readonly BoardStroke[], layout: PostcardLayout) => ChallengeWorld;
    /** Player-facing message for each result its world can report. */
    readonly results: Readonly<Record<string, string>>;
}

export type Challenge = FixedChallenge | PostcardChallenge;

export const FIXED_CHALLENGES: Readonly<Record<FixedChallengeKey, FixedChallenge>> = {
    drawbridge: {
        kind: 'fixed',
        title: 'Raise the Drawbridge',
        objective: 'Lift the drawbridge and let the tug reach the red buoy.',
        hint:
            'Draw a crooked weight above the short arm, left of the brass pivot. More ink makes it heavier. A loop around the small peg can hang from it.',
        World: DrawbridgePhysics,
        results: { berthed: 'The tug made it to the buoy!', blocked: 'The tug missed its berth. Try another shape.' }
    },
    train: {
        kind: 'fixed',
        title: 'Night Train',
        objective: 'Keep the suitcase on the rack when the train brakes.',
        hint:
            'The suitcase will slide to the right. The two brass pegs can hold a hook. How far down would its long end need to hang?',
        World: NightTrain,
        results: { secured: 'The suitcase stayed on the rack!', fallen: 'The suitcase slipped. Try another shape.' }
    },
    breakfast: {
        kind: 'fixed',
        title: 'Breakfast Shift',
        objective: 'Crack the egg and land the yolk in the frying pan.',
        hint:
            'A hard landing cracks the shell. A sloping stroke resting across the two wooden pegs can guide what comes out.',
        World: BreakfastShift,
        results: { served: 'Breakfast is served!', spilled: 'The yolk missed the pan. Try another shape.' }
    },
    pottery: {
        kind: 'fixed',
        title: 'Pottery Shop',
        objective: 'Close the hinged shutter and keep the blue vase upright on its shelf.',
        hint:
            'The shutter is propped open. A weight near its brass handle can tip it past the catch. Watch where your weight lands afterward.',
        World: PotteryShop,
        results: {
            sheltered: 'Shutter closed. Vase safe!',
            unprotected: 'The shutter and vase both need to settle safely. Try again.'
        }
    }
};

const POSTCARDS: { readonly [Scene in PostcardScene]: PostcardDefinition<Scene>; } = {
    orchard: {
        title: 'Windfall Orchard',
        objective: 'Catch the falling apple in the wooden basket and let it settle.',
        hint: 'A sloping stroke across the two branch pegs makes a chute. Give the apple a gentle landing.',
        World: Orchard,
        results: { picked: 'One apple, safely picked!', missed: 'The basket is still waiting. Try a different chute.' }
    },
    belfry: {
        title: 'The Sleepy Belfry',
        objective: 'Swing the brass bell into the red striker to wake the village.',
        hint:
            'The bell swings from the round pin. Try dropping a weight onto the wooden handle beyond the overhead beam.',
        World: Belfry,
        results: {
            rang: 'The bell rang across the rooftops!',
            silent: 'The village slept on. Give the bell a bigger swing.'
        }
    },
    beacon: {
        title: 'Lantern Watch',
        objective: 'Raise the gold lantern above the striped marker and hold it there for a second.',
        hint: 'The lantern is on one end of a seesaw. Where could a counterweight come to rest?',
        World: Beacon,
        results: {
            lit: 'The lantern is high enough to signal the boats!',
            dark: 'The lantern needs more time above the marker.'
        }
    }
};

const FIXED_CHALLENGE_BY_KEY = new Map<string, FixedChallenge>(Object.entries(FIXED_CHALLENGES));

export function resolveChallenge(key: string): Challenge | undefined {
    const fixed = FIXED_CHALLENGE_BY_KEY.get(key);
    if (fixed !== undefined) {
        return fixed;
    }
    const layout = resolvePostcardLayout(key);
    return layout === undefined ? undefined : { ...POSTCARDS[layout.scene], kind: 'postcard', layout };
}
