export type PostcardScene = 'orchard' | 'belfry' | 'beacon';

export interface PostcardLayout {
    readonly scene: PostcardScene;
    readonly direction: 1 | -1;
    readonly center: number;
    readonly lift: number;
}

interface PostcardOutcome {
    readonly solved: string;
    readonly missed: string;
}

// The versioned board key travels in normal room snapshots. It describes only
// bounded game parameters. Every client reconstructs the same fixtures from it.
const POSTCARD_SCENES: readonly PostcardScene[] = ['orchard', 'belfry', 'beacon'];
const POSTCARD_VARIANTS = 12;
const GENTLE_VARIANTS = 6;
const POSTCARD_OUTCOMES: Readonly<Record<PostcardScene, PostcardOutcome>> = {
    orchard: { solved: 'picked', missed: 'missed' },
    belfry: { solved: 'rang', missed: 'silent' },
    beacon: { solved: 'lit', missed: 'dark' }
};
const postcardLayoutByKey = new Map<string, PostcardLayout>(
    POSTCARD_SCENES.flatMap((scene) =>
        Array.from({ length: POSTCARD_VARIANTS }, (_, variant): [string, PostcardLayout] => [
            toPostcardKey(scene, variant),
            toPostcardLayout(scene, variant)
        ])
    )
);

export function resolvePostcardLayout(key: string): PostcardLayout | undefined {
    return postcardLayoutByKey.get(key);
}

export function computeSurpriseBoard(current: string, entropy: number, result: string): string {
    const previous = resolvePostcardLayout(current)?.scene;
    const choices = POSTCARD_SCENES.filter((scene) => scene !== previous);
    const draw = Math.floor(entropy / choices.length);
    const outcome = previous === undefined ? undefined : POSTCARD_OUTCOMES[previous];
    return toPostcardKey(choices[entropy % choices.length], computeSurpriseVariant(outcome, result, draw));
}

function computeSurpriseVariant(outcome: PostcardOutcome | undefined, result: string, draw: number): number {
    // After a solved postcard, offer the longer catch, wider bell gap or higher light.
    // After a miss, deal from the six gentler layouts of the new scene.
    if (outcome !== undefined && result === outcome.solved) {
        return GENTLE_VARIANTS + draw % GENTLE_VARIANTS;
    }
    if (outcome !== undefined && result === outcome.missed) {
        return draw % GENTLE_VARIANTS;
    }
    return draw % POSTCARD_VARIANTS;
}

function toPostcardKey(scene: PostcardScene, variant: number): string {
    return 'postcard1-' + scene + '-' + variant;
}

function toPostcardLayout(scene: PostcardScene, variant: number): PostcardLayout {
    return {
        scene,
        direction: variant % 2 === 0 ? 1 : -1,
        center: [6.8, 8, 9.2][Math.floor(variant / 2) % 3],
        lift: variant < GENTLE_VARIANTS ? 0 : 0.7
    };
}
