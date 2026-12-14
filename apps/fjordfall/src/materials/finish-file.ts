import Ajv from 'ajv';
import { surfaceEffects, type PaintProperties } from '../drawing/palette.ts';
import { readPresetFile } from '../library/local-presets.ts';
import { paintPropertiesSchema, record } from '../world/is-world-shape.ts';

export interface FinishFile {
    readonly format: 'fjordfall-finish-v1';
    readonly name: string;
    readonly effect: typeof surfaceEffects[number] | 'None';
    readonly properties: PaintProperties;
}
export const isFinishFile = new Ajv({ strict: true }).compile<FinishFile>(record({
    format: { const: 'fjordfall-finish-v1' },
    name: { type: 'string', maxLength: 40, pattern: '\\S' },
    effect: { enum: [...surfaceEffects, 'None'] },
    properties: paintPropertiesSchema
}));
export function readFinishFile(file: Pick<File, 'size' | 'text'>) {
    return readPresetFile(file, 'finish', isFinishFile);
}
