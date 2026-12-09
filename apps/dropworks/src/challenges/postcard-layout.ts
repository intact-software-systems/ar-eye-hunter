export type PostcardScene = 'orchard' | 'belfry' | 'beacon';

export interface PostcardLayout {
    readonly scene: PostcardScene;
    readonly direction: 1 | -1;
    readonly center: number;
    readonly lift: number;
}

export interface PostcardOutcome {
    readonly solved: string;
    readonly missed: string;
}

/** The result each postcard world reports when it is solved or missed; the catalog words one message per key. */
export const POSTCARD_RESULTS = {
    orchard: { solved: 'picked', missed: 'missed' },
    belfry: { solved: 'rang', missed: 'silent' },
    beacon: { solved: 'lit', missed: 'dark' }
} as const satisfies Readonly<Record<PostcardScene, PostcardOutcome>>;

export type PostcardResult<Scene extends PostcardScene> = (typeof POSTCARD_RESULTS)[Scene][keyof PostcardOutcome];

// The versioned board key travels in normal room snapshots. It describes only
// bounded game parameters. Every client reconstructs the same fixtures from it.
const POSTCARD_SCENES: readonly PostcardScene[] = ['orchard', 'belfry', 'beacon'];
const POSTCARD_VARIANTS = 12;
// Each scene deals its gentle variants first, then the harder ones that follow them.
const GENTLE_VARIANTS = 6;
const FIRST_HARDER_VARIANT = GENTLE_VARIANTS;
const HARDER_VARIANTS = POSTCARD_VARIANTS - FIRST_HARDER_VARIANT;
const HARDER_LIFT = 0.7;
const POSTCARD_CENTERS = [6.8, 8, 9.2];
const POSTCARD_LAYOUT_BY_KEY = new Map<string, PostcardLayout>(
    POSTCARD_SCENES.flatMap((scene) =>
        Array.from({ length: POSTCARD_VARIANTS }, (_, variant): [string, PostcardLayout] => [
            toPostcardKey(scene, variant),
            toPostcardLayout(scene, variant)
        ])
    )
);

export function resolvePostcardLayout(key: string): PostcardLayout | undefined {
    return POSTCARD_LAYOUT_BY_KEY.get(key);
}

/** Deals the next postcard from `random`, which returns numbers in [0, 1) as `Math.random` does. */
export function computeSurpriseBoard(current: string, random: () => number, result: string): string {
    const previous = resolvePostcardLayout(current)?.scene;
    const choices = POSTCARD_SCENES.filter((scene) => scene !== previous);
    const scene = choices[computeDrawIndex(random, choices.length)];
    const outcome = previous === undefined ? undefined : POSTCARD_RESULTS[previous];
    return toPostcardKey(scene, computeSurpriseVariant(outcome, result, random));
}

function computeSurpriseVariant(outcome: PostcardOutcome | undefined, result: string, random: () => number): number {
    // After a solved postcard, offer the longer catch, wider bell gap or higher light.
    // After a miss, deal from the gentler layouts of the new scene.
    if (outcome !== undefined && result === outcome.solved) {
        return FIRST_HARDER_VARIANT + computeDrawIndex(random, HARDER_VARIANTS);
    }
    if (outcome !== undefined && result === outcome.missed) {
        return computeDrawIndex(random, GENTLE_VARIANTS);
    }
    return computeDrawIndex(random, POSTCARD_VARIANTS);
}

function computeDrawIndex(random: () => number, count: number): number {
    return Math.floor(random() * count);
}

function toPostcardKey(scene: PostcardScene, variant: number): string {
    return 'postcard1-' + scene + '-' + variant;
}

function toPostcardLayout(scene: PostcardScene, variant: number): PostcardLayout {
    return {
        scene,
        direction: variant % 2 === 0 ? 1 : -1,
        center: POSTCARD_CENTERS[Math.floor(variant / 2) % POSTCARD_CENTERS.length],
        lift: variant < FIRST_HARDER_VARIANT ? 0 : HARDER_LIFT
    };
}
