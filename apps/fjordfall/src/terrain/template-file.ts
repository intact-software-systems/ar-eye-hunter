import Ajv from 'ajv';

import { readPresetFile } from '../library/local-presets.ts';
import { generationSchema, landscapeRecord } from '../world/geometry/is-world-shape.ts';
import type { Generation, Terrain } from './landscapes.ts';

export interface TemplateFile extends Pick<Terrain, 'season' | 'iceWalking'> {
    readonly format: 'fjordfall-template-v1';
    readonly name: string;
    readonly landscape: Terrain['landscape'];
    readonly size: Terrain['size'];
    readonly seed: number;
    readonly weather: Terrain['weather'];
    readonly dayCycleMinutes?: Terrain['dayCycleMinutes'];
    readonly night: boolean;
    readonly generation: Generation;
}

export const isTemplateFile = new Ajv({ strict: true }).compile<TemplateFile>(landscapeRecord({
    format: { const: 'fjordfall-template-v1' },
    name: { type: 'string', maxLength: 40, pattern: '\\S' },
    generation: generationSchema
}));

export function readTemplateFile(file: Pick<File, 'size' | 'text'>) {
    return readPresetFile(file, 'template', isTemplateFile);
}
