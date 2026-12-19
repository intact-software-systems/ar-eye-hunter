import { AREA, MAX_DEPTH } from '../drawing/extrusion.ts';
import { partAbilities } from './part-selection.ts';

export const partIdSchema = { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,64}$' };

function closed(properties: Record<string, object>) {
    return { type: 'object', required: Object.keys(properties), properties, additionalProperties: false };
}
function vector(limit: number) {
    return { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number', minimum: -limit, maximum: limit } };
}
const block = { type: 'integer', minimum: 0, maximum: AREA * MAX_DEPTH - 1 };
const name = { type: 'string', pattern: '\\S', maxLength: 48 };
const flag = { type: 'boolean' };
const key = closed({
    time: { type: 'number', minimum: 0, maximum: 60 },
    translation: vector(64),
    rotation: vector(3600),
    scale: { type: 'number', minimum: 0.1, maximum: 5 }
});
const motion = closed({
    name,
    duration: { type: 'number', minimum: 0.1, maximum: 60 },
    speed: { type: 'number', minimum: 0.1, maximum: 8 },
    loop: flag,
    reverse: flag,
    repeat: { type: 'integer', minimum: 1, maximum: 100 },
    keys: { type: 'array', items: key, minItems: 1, maxItems: 64 }
});
const gripper = closed({
    kind: { const: 'Gripper' },
    axis: { enum: ['x', 'z'] },
    distance: { enum: [-60, -40, -30, -20, -10, 10, 20, 30, 40, 60] },
    rise: { enum: [10, 20, 40, 60] }
});
const conveyor = closed({
    kind: { const: 'Conveyor' },
    axis: { enum: ['x', 'z'] },
    distance: { enum: [-20, -10, -5, 5, 10, 20] }
});
const transport = { oneOf: [gripper, conveyor] };
const clip = { ...motion, properties: { ...motion.properties, transport } };
const part = closed({
    id: partIdSchema,
    name,
    pivot: block,
    blocks: { type: 'array', items: block, minItems: 1, maxItems: AREA * MAX_DEPTH, uniqueItems: true },
    locked: flag,
    hidden: flag,
    ability: { enum: partAbilities },
    axis: { enum: ['x', 'y', 'z'] },
    travel: { type: 'number', minimum: -64, maximum: 64 },
    light: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }
});
export const partsSchema = {
    type: 'array',
    minItems: 1,
    maxItems: 32,
    items: {
        oneOf: [
            { ...part, properties: { ...part.properties, clip, stiffness: { enum: ['Soft', 'Firm'] } } },
            closed({ ...part.properties, whole: { const: true }, blocks: { type: 'array', maxItems: 0 }, clip })
        ]
    }
};
