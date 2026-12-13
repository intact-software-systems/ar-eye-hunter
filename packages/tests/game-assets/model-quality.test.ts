import { expect, it } from 'vitest';

import { resolveModelLevel, resolveModelQuality } from '../../game-assets/model-quality.ts';

it('caps manual settings at GPU limits and uses hardware hints for automatic choice', () => {
    const device = { maxTextureSize: 8192, cores: 12, memoryGB: 8 };
    expect(resolveModelQuality('auto', device)).toBe('ultra');
    expect(resolveModelQuality('auto', { ...device, memoryGB: 2 })).toBe('low');
    expect(resolveModelQuality('auto', { ...device, cores: 4 })).toBe('medium');
    expect(resolveModelQuality('auto', { ...device, cores: undefined, memoryGB: undefined })).toBe('high');
    expect(resolveModelQuality('ultra', { ...device, maxTextureSize: 1024 })).toBe('medium');
    expect(resolveModelQuality('low', device)).toBe('low');
});

it('selects available levels within texture caps even for sparse or untextured selections', () => {
    const selection = {
        pixels: 400,
        previous: undefined,
        maxTextureSize: 8192,
        levels: [
            { file: 'hero', heightMetres: 1, textureSize: 4096, bytes: 100, textureBytes: 0, clipSeconds: {} },
            { file: 'small', heightMetres: 1, textureSize: 512, bytes: 100, textureBytes: 0, clipSeconds: {} }
        ]
    };
    expect(resolveModelLevel({ ...selection, quality: 'ultra' })).toBe(0);
    expect(resolveModelLevel({ ...selection, quality: 'high' })).toBe(1);
    expect(resolveModelLevel({ ...selection, quality: 'low', maxTextureSize: 256 })).toBeUndefined();
    expect(
        resolveModelLevel({
            ...selection,
            quality: 'low',
            levels: [{ file: 'static', heightMetres: 1, textureSize: 0, bytes: 100, textureBytes: 0, clipSeconds: {} }]
        })
    ).toBe(0);
    expect(resolveModelLevel({ ...selection, quality: 'ultra', pixels: 8 })).toBe(1);
});
