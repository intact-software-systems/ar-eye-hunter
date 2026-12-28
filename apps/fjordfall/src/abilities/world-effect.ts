import type { RainbowBridgeAim } from '../play/effects/rainbow-bridge.ts';

export const worldEffects = [
    'Rainbow trail',
    'Rain',
    'Warmth',
    'Open flowers',
    'Stars',
    'Call companion',
    'Rainbow bridge'
] as const;
export type WorldEffect = typeof worldEffects[number];

export const effectRadius = 4;
export const effectSeconds = 12;
export const bridgeDrawingRange = 18;

export interface ActiveWorldEffect {
    readonly source: string;
    readonly kind: WorldEffect;
    readonly radius: number;
    readonly startTick: number;
    readonly endTick: number;
}

interface DrawingControl {
    readonly source: string;
    readonly name: string;
    readonly active: boolean;
}
export interface TimedEffectControl extends DrawingControl {
    readonly kind: Exclude<WorldEffect, 'Rainbow bridge'>;
    readonly seconds: number;
}
export interface RainbowBridgeControl extends DrawingControl, RainbowBridgeAim {
    readonly kind: 'Rainbow bridge';
    readonly seconds?: never;
}

export type WorldEffectControl = TimedEffectControl | RainbowBridgeControl;
