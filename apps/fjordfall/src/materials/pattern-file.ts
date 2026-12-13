import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import Ajv from 'ajv';
import { palette } from '../drawing/palette.ts';
import { record } from '../world/is-world-shape.ts';
import type { PixelPattern } from './pixel-pattern.ts';

export interface PatternFile {
    readonly format: 'fjordfall-pattern-v1';
    readonly name: string;
    readonly pattern: PixelPattern;
}
const valid = new Ajv({ strict: true }).compile<PatternFile>(record({
    format: { const: 'fjordfall-pattern-v1' },
    name: { type: 'string', maxLength: 40, pattern: '\\S' },
    pattern: record({
        tile: {
            type: 'array',
            minItems: 16,
            maxItems: 16,
            items: { type: 'integer', minimum: 0, maximum: palette.length }
        },
        turns: { type: 'integer', minimum: 0, maximum: 3 },
        scale: { type: 'integer', minimum: 1, maximum: 4 },
        channel: { enum: ['Both', 'Surface', 'Colour'] }
    })
}));
export function isPatternFile(value: unknown): value is PatternFile {
    return valid(value) && value.pattern.tile.some(Boolean);
}
export async function readPatternFile(file: Pick<File, 'size' | 'text'>): Promise<PatternFile | string> {
    if (file.size > 4096) {
        return 'Pattern files must fit in 4 KiB.';
    }
    try {
        const value: ApiJsonValue = JSON.parse(await file.text());
        return isPatternFile(value) ? value : 'Invalid or unsupported pattern.';
    }
    catch {
        return 'Could not read the pattern file.';
    }
}
