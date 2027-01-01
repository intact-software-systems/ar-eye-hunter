import * as THREE from 'three';

import {
    colours,
    finishes,
    palette,
    surfaceEffects
} from '../drawing/palette.ts';

export const tiles = colours.length;
export const rows = finishes.length + surfaceEffects.length;
const tileSize = 16;
export const width = tiles * tileSize;
export const height = rows * tileSize;

function textureValue(material: typeof finishes[number], x: number, y: number) {
    const grain = ((x * 39 + y * 13 + x * y * 7) % 29) / 29;
    switch (material) {
        case 'Timber':
            return (y % 5 === 0 ? 0.62 : 0.82) + 0.1 * grain + 0.1 * Math.sin(y + x * 0.15);
        case 'Glass':
            return (x + y) % 13 < 3 ? 1.4 : 0.95;
        case 'Steel':
            return (x === 1 || y === 1 || x === 14 || y === 14) ? 0.64 : 1.04 + 0.18 * Math.sin((x + y) / 4);
        case 'Paint':
            return 1;
    }
}

function pixel(tile: number, x: number, y: number) {
    return (tile % tiles * tileSize + x + (Math.floor(tile / tiles) * tileSize + y) * width) * 4;
}

export function createSurfacePixels() {
    const bytes = new Uint8Array(width * height * 4);
    for (const [index, { colour, material }] of palette.entries()) {
        const base = new THREE.Color(colour).convertLinearToSRGB().toArray();
        for (let y = 0; y < tileSize; y++) {
            for (let x = 0; x < tileSize; x++) {
                const offset = pixel(index, x, y);
                const factor = textureValue(material, x, y);
                for (let channel = 0; channel < 3; channel++) {
                    const value = base[channel] * 255 * factor;
                    bytes[offset + channel] = material === 'Paint' ? Math.round(value) : Math.min(255, value);
                }
                bytes[offset + 3] = material === 'Glass' ? 155 : 255;
            }
        }
    }

    return bytes;
}
export function animateSurfacePixels(bytes: Uint8Array, phase: number) {
    for (let y = 0; y < tileSize; y++) {
        for (let x = 0; x < tileSize; x++) {
            animatePixel(bytes, { x, y }, phase);
        }
    }
}
function animatePixel(bytes: Uint8Array, { x, y }: { x: number; y: number; }, phase: number) {
    const wave = Math.sin(y * 1.15 + phase * 2 + Math.cos(x * .7 + phase));
    const crack = Math.sin(x * .85 + Math.cos(y * .6 + phase)) +
        Math.cos(y * .85 + Math.sin(x * .55 - phase));
    const pulse = (1 + Math.cos(phase * 2 - Math.hypot(x - 7.5, y - 7.5) * .75)) * .5;
    for (let i = 0; i < tiles; i++) {
        const source = pixel(i, x, y);
        const water = pixel(palette.length + i, x, y);
        const lava = water + width * tileSize * 4;
        const light = lava + width * tileSize * 4;
        for (let c = 0; c < 3; c++) {
            const pigment = bytes[source + c];
            bytes[water + c] = Math.min(
                255,
                pigment * .48 + c * 48 + (wave > .78 ? 89 : 24 + wave * 18)
            );
            bytes[lava + c] = crack > .35
                ? pigment * .24 + 14
                : Math.min(255, pigment * .36 + (c === 0 ? 224 : c === 1 ? 74 - crack * 46 : 12));
            bytes[light + c] = Math.min(255, pigment * (.66 + pulse * .44) + pulse * 86);
        }
        bytes[water + 3] = 215;
        bytes[lava + 3] = 255;
        bytes[light + 3] = 255;
    }
}
