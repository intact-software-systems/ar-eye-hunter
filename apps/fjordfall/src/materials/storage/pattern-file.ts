import Ajv from 'ajv';

import { palette } from '../../drawing/palette.ts';
import { readPresetFile } from '../../library/local-presets.ts';
import { record } from '../../world/geometry/is-world-shape.ts';
import type { PixelPattern } from '../patterns/pixel-pattern.ts';

export interface PatternFile {
    readonly format: 'fjordfall-pattern-v1';
    readonly name: string;
    readonly pattern: PixelPattern;
}
export const isPatternFile = new Ajv({ strict: true }).compile<PatternFile>(record({
    format: { const: 'fjordfall-pattern-v1' },
    name: { type: 'string', maxLength: 40, pattern: '\\S' },
    pattern: record({
        tile: {
            type: 'array',
            minItems: 16,
            maxItems: 16,
            contains: { type: 'integer', minimum: 1 },
            items: { type: 'integer', minimum: 0, maximum: palette.length }
        },
        turns: { type: 'integer', minimum: 0, maximum: 3 },
        scale: { type: 'integer', minimum: 1, maximum: 4 },
        channel: { enum: ['Both', 'Surface', 'Colour'] }
    })
}));
export function readPatternFile(file: Pick<File, 'size' | 'text'>) {
    return readPresetFile(file, 'pattern', isPatternFile);
}
