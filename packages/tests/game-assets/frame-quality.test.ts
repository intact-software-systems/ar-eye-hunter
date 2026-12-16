import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { Scene } from '@babylonjs/core/scene.js';
import {
    afterEach,
    expect,
    it
} from 'vitest';

import { AdaptiveModels } from '../../game-assets/adaptive-models.ts';

import { replayFrames } from './replay-frames.ts';

const targetMs = 1000 / 30;
let engine: NullEngine;

afterEach(() => engine.dispose());

function createModels(maxTextureSize: number): AdaptiveModels {
    engine = new NullEngine();
    engine.getCaps().maxTextureSize = maxTextureSize;
    return new AdaptiveModels(new Scene(engine), {
        files: {},
        baseUrl: '',
        quality: 'ultra',
        fetch,
        requestRedraw: () => {}
    });
}

it('lowers one detail tier after sustained misses and recovers more slowly at a capped 30 fps', () => {
    const models = createModels(8192);
    replayFrames(models, 39, 50);
    expect(models.quality).toBe('ultra');
    replayFrames(models, 1, 50);
    expect(models.quality).toBe('high');
    replayFrames(models, 40, 50);
    expect(models.quality).toBe('medium');
    replayFrames(models, 84, 75);
    expect(models.quality).toBe('low');
    replayFrames(models, 119, 33.4);
    expect(models.quality).toBe('low');
    replayFrames(models, 1, 33.4);
    expect(models.quality).toBe('medium');
    replayFrames(models, 480, 16.67);
    expect(models.quality).toBe('ultra');
});

it('rejects isolated stalls and interruptions and holds detail through jitter around the target', () => {
    const models = createModels(4096);
    replayFrames(models, 20, 50);
    models.observeFrame(5000, targetMs);
    replayFrames(models, 20, 50);
    models.resetFrameHistory();
    replayFrames(models, 20, 50);
    replayFrames(models, 60, 16.67);
    models.observeFrame(220, targetMs);
    replayFrames(models, 60, 16.67);
    expect(models.quality).toBe('ultra');

    models.resetFrameHistory();
    replayFrames(models, 40, 50);
    expect(models.quality).toBe('high');
    for (let i = 0; i < 120; i++) {
        models.observeFrame(33.4, targetMs);
        models.observeFrame(42, targetMs);
    }
    expect(models.quality).toBe('high');
});

it('starts a new choice at its device ceiling and never promotes above the user selection', () => {
    const models = createModels(2048);
    replayFrames(models, 480, 16.67);
    expect(models.quality).toBe('high');
    replayFrames(models, 60, 50);
    expect(models.quality).toBe('medium');
    models.setQuality('high');
    expect(models.quality).toBe('high');
    replayFrames(models, 20, 50);
    expect(models.quality).toBe('high');
    replayFrames(models, 480, 16.67);
    expect(models.quality).toBe('high');
    models.setQuality('medium');
    replayFrames(models, 40, 50);
    expect(models.quality).toBe('low');
    replayFrames(models, 480, 16.67);
    expect(models.quality).toBe('medium');
});

it('uses only valid intervals for the current budget, when switching frame targets', () => {
    const models = createModels(4096);
    replayFrames(models, 20, 50);
    for (let i = 0; i < 40; i++) {
        models.observeFrame(25, 1000 / 60);
    }
    expect(models.quality).toBe('ultra');
    for (const invalid of [NaN, -1, Infinity, 0]) {
        models.observeFrame(invalid, 1000 / 60);
        models.observeFrame(25, invalid);
    }
    for (let i = 0; i < 40; i++) {
        models.observeFrame(25, 1000 / 60);
    }
    expect(models.quality).toBe('high');
});
