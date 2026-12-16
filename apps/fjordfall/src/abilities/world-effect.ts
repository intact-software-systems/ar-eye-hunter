export const worldEffects = ['Rainbow trail', 'Rain', 'Warmth', 'Open flowers', 'Stars', 'Call companion'] as const;
export type WorldEffect = typeof worldEffects[number];

export const effectRadius = 4;
export const effectSeconds = 12;

export interface ActiveWorldEffect {
    readonly source: string;
    readonly kind: WorldEffect;
    readonly radius: number;
    readonly startTick: number;
    readonly endTick: number;
}

export interface WorldEffectControl {
    readonly source: string;
    readonly name: string;
    readonly kind: WorldEffect;
    readonly active: boolean;
    readonly seconds: number;
}
