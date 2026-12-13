export const modelQualityChoices = ['auto', 'low', 'medium', 'high', 'ultra'] as const;
export type ModelQuality = typeof modelQualityChoices[number];
export type ResolvedModelQuality = Exclude<ModelQuality, 'auto'>;

export interface ModelDevice {
    readonly maxTextureSize: number;
    readonly cores: number | undefined;
    readonly memoryGB: number | undefined;
}

export interface ModelLevel {
    readonly file: string;
    readonly bytes: number;
    readonly textureBytes: number;
    readonly heightMetres: number;
    readonly textureSize: number;
    readonly clipSeconds: Readonly<Record<string, number>>;
}

export interface ModelSelection {
    readonly levels: readonly ModelLevel[];
    readonly pixels: number;
    readonly previous: number | undefined;
    readonly quality: ResolvedModelQuality;
    readonly maxTextureSize: number;
}

export const modelProfiles = {
    low: { textureSize: 512, finest: 3 },
    medium: { textureSize: 1024, finest: 2 },
    high: { textureSize: 2048, finest: 1 },
    ultra: { textureSize: 4096, finest: 0 }
} as const;

const thresholds = [240, 110, 45];

export function resolveModelQuality(choice: ModelQuality, device: ModelDevice): ResolvedModelQuality {
    const requested = choice === 'auto' ? resolveAutomaticQuality(device) : choice;
    const maxEdge = Math.min(device.maxTextureSize, modelProfiles[requested].textureSize);
    if (maxEdge >= modelProfiles.ultra.textureSize) {
        return 'ultra';
    }
    if (maxEdge >= modelProfiles.high.textureSize) {
        return 'high';
    }
    return maxEdge >= modelProfiles.medium.textureSize ? 'medium' : 'low';
}

export function resolveModelLevel(selection: ModelSelection): number | undefined {
    const { levels, pixels, previous, quality, maxTextureSize } = selection;
    const profile = modelProfiles[quality];
    const limit = Math.min(maxTextureSize, profile.textureSize);
    let band = 0;
    for (const threshold of thresholds) {
        const margin = previous === undefined ? 1 : previous > band ? 1.1 : 0.9;
        if (pixels > threshold * margin) {
            break;
        }
        band++;
    }

    const first = Math.min(Math.max(band, profile.finest), levels.length - 1);
    for (let index = first; index >= 0 && index < levels.length; index++) {
        if (levels[index].textureSize <= limit) {
            return index;
        }
    }
    return undefined;
}

function resolveAutomaticQuality({ cores, memoryGB }: ModelDevice): ResolvedModelQuality {
    const capacity = Math.min(cores ?? Infinity, memoryGB ?? Infinity);
    if (capacity <= 2) {
        return 'low';
    }
    if (capacity <= 4) {
        return 'medium';
    }
    return cores !== undefined && cores >= 8 ? 'ultra' : 'high';
}

export function resolvePoseInterval(pixels: number): number {
    return pixels <= thresholds[2] ? 1 / 12 : pixels <= thresholds[1] ? 1 / 24 : 0;
}
