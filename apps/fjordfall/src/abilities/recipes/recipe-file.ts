import Ajv from 'ajv';

import { readPresetFile } from '../../library/local-presets.ts';
import { personalities } from '../../play/swimming/swim.ts';
import { record, swimScheduleSchema } from '../../world/geometry/is-world-shape.ts';
import type { MotionRecipe } from './motion-recipe.ts';

export interface RecipeFile {
    readonly format: 'fjordfall-recipe-v1';
    readonly name: string;
    readonly recipe: MotionRecipe;
}

const flag = { type: 'boolean' };
const speed = { type: 'integer', minimum: 1, maximum: 16 };
const distance = { type: 'integer', minimum: 1, maximum: 16 };
export const isRecipeFile = new Ajv({ strict: true }).compile<RecipeFile>(record({
    format: { const: 'fjordfall-recipe-v1' },
    name: { type: 'string', maxLength: 40, pattern: '\\S' },
    recipe: {
        oneOf: [
            record({
                kind: { const: 'Swim' },
                personality: { enum: personalities },
                nearby: flag,
                radius: { type: 'integer', minimum: 1, maximum: 50 },
                speed: { ...speed, maximum: 8 }
            }, { schedule: swimScheduleSchema }),
            record({ kind: { enum: ['Vehicle', 'Fly'] }, speed, horn: flag, lights: flag }),
            record({ kind: { enum: ['Wander', 'Companion'] }, speed, distance }),
            record({
                kind: { enum: ['Walk', 'Moving platform'] },
                speed,
                distance,
                direction: { enum: ['Forward', 'Back', 'Left', 'Right'] }
            }),
            record({
                kind: { const: 'Living plant' },
                sway: { type: 'integer', minimum: 1, maximum: 45 },
                duration: { type: 'integer', minimum: 1, maximum: 8 }
            }),
            record({ kind: { const: 'Portal' }, solid: flag }),
            record({ kind: { const: 'Door' }, bell: flag })
        ]
    }
}));
export function readRecipeFile(file: Pick<File, 'size' | 'text'>) {
    return readPresetFile(file, 'recipe', isRecipeFile);
}
