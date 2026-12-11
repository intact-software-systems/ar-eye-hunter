import { EmergencyPancake } from './emergency-pancake.ts';
import { GravityDepartment } from './gravity-department.ts';
import { SmallMoons } from './small-moons.ts';
import { hasOneLineChallenge, isOneLine, standardBoard } from './one-line.ts';
import type { BoardStroke } from '../drawing/ink.ts';
import { BELL_RELAY_LAYOUTS } from './bell-relay.ts';
import type { BellRelayLayout } from './bell-relay.ts';
import { BreakfastShift } from './breakfast-shift.ts';
import type { ChallengeWorld } from './challenge-world.ts';
import { DrawbridgePhysics } from './drawbridge-physics.ts';
import { LastFerryAcross } from './last-ferry-across.ts';
import { LastMailAcross } from './last-mail-across.ts';
import { MarbleMidway } from './marble-midway.ts';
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

export type FixedChallengeKey = 'drawbridge' | 'train' | 'breakfast' | 'pottery' | 'mail' | 'ferry' | 'coaster' | 'department' | 'pancake' | 'observatory';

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

export interface RelayChallenge extends ChallengeText {
    readonly kind: 'relay';
    readonly layout: BellRelayLayout;
    readonly results: Readonly<Record<string, string>>;
}

export type Challenge = FixedChallenge | PostcardChallenge | RelayChallenge;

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
    pancake: {
        kind: 'fixed', title: 'The Emergency Pancake',
        objective: 'Trip the spring spatula with the marble. Catch the flying pancake and serve it on the green plate.',
        hint: 'Use the left pair of pins for the marble and the right pair for the pancake. You can connect two ramps underneath.',
        World: EmergencyPancake,
        results: { served: 'Breakfast gets a 9!', splatted: 'Pancake down! The judge gives it a 10.', unflipped: 'The judge is still waiting for breakfast.' }
    },
    department: {
        kind: 'fixed', title: 'The Department of Gravity',
        objective: 'File amber in the brass IN tray to release blue. File blue in the OUT tray.',
        hint: 'A high arch can connect two downhill chutes. End each just outside its tray.',
        World: GravityDepartment, results: { approved: 'Approved! Both marbles filed.', returned: 'Return to sender!' }
    },
    observatory: {
        kind: 'fixed', title: 'Observatory for Very Small Moons',
        objective: 'Tip the brass telescope handle with amber. Send the blue moon through the open barrel.',
        hint: 'Rest a ramp on the two brass pegs. Aim for the gold handle, to the left of the telescope mount.',
        World: SmallMoons, results: { discovered: 'A new moon! The astronomer names it Me.', cocoa: 'An important discovery in the cocoa.' }
    },
    coaster: {
        kind: 'fixed',
        title: 'Marble Midway',
        objective: 'Get both marbles from the start rail into the striped finish cup.',
        hint: 'Rest your track on the two brass pegs. Leave a gentle downhill slope so the second marble keeps rolling.',
        World: MarbleMidway,
        results: { finished: 'Both marbles made the finish!', derailed: 'A marble missed the cup. Edit your track and retry.' }
    },
    ferry: {
        kind: 'fixed',
        title: 'Last Ferry Across',
        objective: 'Catch the moving ferry and deliver the mail to the far dock with seven units of ink.',
        hint: 'The ferry pulls away as the van starts. Use the high bank to support a ramp, and watch where the front wheels land.',
        World: LastFerryAcross,
        results: {
            delivered: 'The ferry mail reached the far dock!',
            missed: 'The van missed its delivery. Edit your shapes and retry.',
            'ink-limit': 'Too much ink for this crossing. Undo a shape and try a shorter route.'
        }
    },
    mail: {
        kind: 'fixed',
        title: 'Last Mail Across',
        objective: 'Get the yellow postal van across the washout with the mail inside.',
        hint: 'The van starts when you drop your ink. Try resting each end of a stroke on a bank.',
        World: LastMailAcross,
        results: { delivered: 'The mail made it across!', stranded: 'The delivery stalled. Edit your drawing and retry.' }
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

export function resolveChallenge(board: string): Challenge | undefined {
    const key = standardBoard(board);
    if (isOneLine(board) && !hasOneLineChallenge(key)) return undefined;
    const fixed = FIXED_CHALLENGE_BY_KEY.get(key);
    if (fixed !== undefined) {
        return fixed;
    }
    const relay = BELL_RELAY_LAYOUTS.find((layout) => layout.key === key);
    if (relay) {
        return {
            kind: 'relay', layout: relay, title: 'The Bell Relay',
            objective: relay.name + ' · Ring the brass bell with amber to release blue. Land both in the finish tray.',
            hint: 'Bridge the two brass pegs. Give amber a smooth approach to the clapper and leave the route open for blue.',
            results: {
                finished: 'Bell rung. Both marbles home!',
                silent: 'The bell stayed silent. Guide amber into the clapper.',
                missed: 'The bell rang! Catch both marbles in the finish tray.'
            }
        };
    }
    const layout = resolvePostcardLayout(key);
    return layout === undefined ? undefined : { ...POSTCARDS[layout.scene], kind: 'postcard', layout };
}
