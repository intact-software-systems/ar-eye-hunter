import Ajv from 'ajv';
import { readPresetFile } from '../library/local-presets.ts';
import { generationSchema, landscapeFields, record } from '../world/is-world-shape.ts';
import type { Generation, Terrain } from './landscapes.ts';
export interface TemplateFile {
    readonly format: 'fjordfall-template-v1';
    readonly name: string;
    readonly landscape: Terrain['landscape'];
    readonly size: Terrain['size'];
    readonly seed: number;
    readonly weather: Terrain['weather'];
    readonly night: boolean;
    readonly generation: Generation;
}
export const isTemplateFile = new Ajv({ strict: true }).compile<TemplateFile>(record({
    format: { const: 'fjordfall-template-v1' },
    name: { type: 'string', maxLength: 40, pattern: '\\S' },
    ...landscapeFields,
    generation: generationSchema
}));
export function readTemplateFile(file: Pick<File, 'size' | 'text'>) {
    return readPresetFile(file, 'template', isTemplateFile);
}
