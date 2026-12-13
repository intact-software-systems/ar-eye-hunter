import type { LayoutEnvironment } from './layout.ts';

export const environmentCubeSize = 16;
export const environmentIntensity = 0.62;

/** Linear RGBA faces in WebGL order (+X, -X, +Y, -Y, +Z, -Z). */
export function createEnvironmentCube(environment: LayoutEnvironment): Uint8Array[] {
    const sky = toRgb(environment.sky);
    const ground = toRgb(environment.ground);
    const horizon = toRgb(environment.key);
    const faces: Uint8Array[] = [];
    for (let face = 0; face < 6; face++) {
        const pixels = new Uint8Array(environmentCubeSize ** 2 * 4);
        for (let row = 0; row < environmentCubeSize; row++) {
            const v = (2 * row + 1) / environmentCubeSize - 1;
            const y = face === 2 ? 1 : face === 3 ? -1 : -v;
            for (let column = 0; column < environmentCubeSize; column++) {
                const u = (2 * column + 1) / environmentCubeSize - 1;
                const elevation = y / Math.hypot(u, v, 1);
                const side = elevation > 0 ? sky : ground;
                // A broad key-coloured band just above the horizon catches curved edges.
                const glow = Math.exp(-(((elevation - 0.08) / 0.14) ** 2));
                const offset = 4 * (row * environmentCubeSize + column);
                for (let channel = 0; channel < 3; channel++) {
                    pixels[offset + channel] = Math.round((1 - glow) * side[channel] + glow * horizon[channel]);
                }
                pixels[offset + 3] = 255;
            }
        }
        faces.push(pixels);
    }
    return faces;
}

function toRgb(hex: string): number[] {
    return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
}
