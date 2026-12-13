const modelTiers = ['low', 'medium', 'high', 'ultra'] as const;
export const modelQualityChoices = ['auto', ...modelTiers] as const;
export type ModelQuality = typeof modelQualityChoices[number];
export type ResolvedModelQuality = typeof modelTiers[number];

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

export class ModelFrameQuality {
    private readonly ceiling: number;
    private tier: number;
    private targetMs = 0;
    private frameCount = 0;
    private windowMs = 0;
    private missedWindows = 0;
    private recoveredWindows = 0;

    constructor(choice: ModelQuality, device: ModelDevice) {
        this.ceiling = modelTiers.indexOf(resolveModelQuality(choice, device));
        this.tier = this.ceiling;
    }

    get quality(): ResolvedModelQuality {
        return modelTiers[this.tier];
    }

    observeFrame(frameMs: number, targetMs: number): void {
        if (!Number.isFinite(frameMs) || frameMs <= 0 || !Number.isFinite(targetMs) || targetMs <= 0) {
            return;
        }
        if (frameMs > 250) {
            this.reset();
            return;
        }
        if (this.targetMs !== targetMs) {
            this.reset();
            this.targetMs = targetMs;
        }

        this.windowMs += frameMs;
        this.frameCount++;
        if (this.windowMs < 1000) {
            return;
        }
        const averageMs = this.windowMs / this.frameCount;
        this.windowMs = 0;
        this.frameCount = 0;
        // Tolerate a 33.4 ms draw on a 30 fps budget. Give a costlier tier longer to earn its return.
        this.missedWindows = averageMs > targetMs * 1.2 ? this.missedWindows + 1 : 0;
        this.recoveredWindows = averageMs <= targetMs * 1.08 ? this.recoveredWindows + 1 : 0;
        if (this.missedWindows >= 2 && this.tier > 0) {
            this.tier--;
        }
        else if (this.recoveredWindows >= 4 && this.tier < this.ceiling) {
            this.tier++;
        }
        else {
            return;
        }
        this.reset();
    }

    /** An idle scene loses its samples but keeps its current detail. */
    reset(): void {
        this.windowMs = 0;
        this.frameCount = 0;
        this.missedWindows = 0;
        this.recoveredWindows = 0;
    }
}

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
