import type { AdaptiveModels } from '../../game-assets/adaptive-models.ts';

export function replayFrames(models: AdaptiveModels, frames: number, frameMs: number): void {
    for (let i = 0; i < frames; i++) {
        models.observeFrame(frameMs);
    }
}
