import Ajv from 'ajv';

import { abilities } from '../../abilities/ability.ts';
import { gaits, rideFeels } from '../../abilities/travel/travel-design.ts';
import { worldEffects } from '../../abilities/world-effect.ts';
import { AREA, MAX_DEPTH } from '../../drawing/extrusion.ts';
import {
    eyeSettings,
    eyeStyles,
    faceDetails,
    faceStepLimit
} from '../../drawing/face/face-details.ts';
import {
    drawingStyles,
    grainDirections,
    palette,
    surfaceEffects
} from '../../drawing/palette.ts';
import { objectives, outcomes } from '../../games/game-definition.ts';
import { directions, layerLimit } from '../../layers/drawing-layers.ts';
import { villageParts, villageUses } from '../../library/village/village-part.ts';
import { partIdSchema, partsSchema } from '../../parts/parts-schema.ts';
import { behaviors } from '../../play/autonomy.ts';
import { materials } from '../../play/physics/material-physics.ts';
import { personalities, swimModes } from '../../play/swimming/swim.ts';
import {
    arrivalTriggers,
    inputTriggers,
    SELF,
    variableChecks
} from '../../rules/object-rule.ts';
import {
    animationActions,
    nonAnimationActions,
    simpleActions,
    sounds,
    variableActions
} from '../../rules/rule-actions.ts';
import {
    climates,
    dayLengths,
    landscapes,
    seasons,
    sizes,
    terrainMaterials,
    weatherChoices
} from '../../terrain/landscapes.ts';
import type { FjordWorld } from '../fjord-world.ts';

export function record(properties: Record<string, object>, optional: Record<string, object> = {}) {
    return {
        type: 'object',
        properties: { ...properties, ...optional },
        required: Object.keys(properties),
        additionalProperties: false
    };
}
function integer(minimum: number, maximum: number) {
    return { type: 'integer', minimum, maximum };
}
export const swimScheduleSchema = record({ activeSeconds: integer(1, 120), restSeconds: integer(1, 120) });
export const paintPropertiesSchema = record({
    transparency: integer(0, 100),
    gloss: integer(0, 100),
    reflection: integer(0, 100)
}, { style: { enum: drawingStyles }, grain: { enum: grainDirections } });
function list(items: object, maxItems: number, minItems = 0) {
    return { type: 'array', items, maxItems, minItems };
}
const identifier = { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,64}$' };
const id = { ...identifier, not: { const: SELF } };
const name = { type: 'string', pattern: '\\S', maxLength: 48 };
const ink = integer(0, palette.length);
const sketchFields = {
    grid: list(ink, AREA, AREA),
    depth: integer(1, MAX_DEPTH),
    palette: { const: palette },
    overrides: {
        type: 'object',
        propertyNames: { pattern: '^(0|[1-9][0-9]{0,4})$' },
        additionalProperties: ink,
        maxProperties: AREA * MAX_DEPTH
    }
};
export const finishFields = {
    effect: { enum: [...surfaceEffects, 'None'] },
    properties: paintPropertiesSchema
};
function faceMap(additionalProperties: object) {
    return {
        type: 'object',
        minProperties: 1,
        maxProperties: AREA * MAX_DEPTH * 6,
        propertyNames: { pattern: '^(0|[1-9][0-9]{0,5})$' },
        additionalProperties
    };
}
export const sketch = record(sketchFields, {
    faceInks: faceMap(integer(1, palette.length)),
    faceFinishes: faceMap(record(finishFields))
});
export const drawing = record(sketchFields, {
    layers: list(
        record({
            id,
            name,
            grid: list(ink, AREA, AREA),
            depth: integer(1, MAX_DEPTH),
            direction: { enum: directions },
            offset: integer(-MAX_DEPTH, MAX_DEPTH),
            locked: { type: 'boolean' },
            visible: { type: 'boolean' }
        }),
        layerLimit,
        1
    )
});
const target = { anyOf: [id, { const: SELF }] };
const seconds = integer(1, 3600);
const amount = integer(-9999, 9999);
const action = {
    oneOf: [
        record({ kind: { enum: simpleActions }, target }),
        record({ kind: { enum: nonAnimationActions }, target, name }),
        record({ kind: { enum: animationActions }, target, name: partIdSchema }),
        record({ kind: { const: 'Wait' }, target, seconds }),
        record({ kind: { const: 'Add count' }, target, amount }),
        record({ kind: { enum: variableActions }, target, name, amount }),
        record({ kind: { const: 'Play sound' }, target, sound: { enum: sounds } })
    ]
};
const condition = {
    oneOf: [
        record({ kind: { enum: ['Has item', 'On team', 'State is'] }, name }),
        record({ kind: { const: 'Count at least' }, amount }),
        record({ kind: { enum: variableChecks }, name, amount }),
        record({ kind: { enum: ['Open', 'Closed', 'Driving'] } })
    ]
};
const sequence = { id, actions: list(action, 4, 1) };
const rule = {
    oneOf: [
        record({ ...sequence, trigger: { enum: [...inputTriggers, ...arrivalTriggers] } }, { condition }),
        record({ ...sequence, trigger: { const: 'Timer' }, seconds }, { condition }),
        record({ ...sequence, trigger: { const: 'Proximity' }, radius: integer(1, 100) }, { condition })
    ]
};
const coordinate = { type: 'number', minimum: -1000, maximum: 1000 };
const point = record({ x: coordinate, z: coordinate });
const art = { asset: identifier, revision: identifier, tint: integer(0, 0xffffff) };
const travelPart = record(art);
const wheelPair = record(art, { springs: { enum: ['Firm', 'Soft'] } });
const mount = { face: integer(0, AREA * MAX_DEPTH * 6 - 1), flip: { type: 'boolean' }, tint: art.tint };
const step = integer(-faceStepLimit, faceStepLimit);
const position = { ...record({ x: step, y: step }), not: { const: { x: 0, y: 0 } } };
const faceDesign = {
    ...record({
        version: { const: 1 },
        style: { enum: eyeStyles },
        personality: { enum: ['Curious', 'Shy'] },
        ...mount
    }, {
        brows: { enum: faceDetails.brows },
        nose: { enum: faceDetails.nose },
        mouth: { enum: faceDetails.mouth },
        gaze: { enum: eyeSettings.gaze },
        eyeDepth: { enum: eyeSettings.eyeDepth },
        highlight: { enum: eyeSettings.highlight },
        positions: {
            ...record({}, { brows: position, nose: position, mouth: position, leftEye: position, rightEye: position }),
            minProperties: 1
        }
    }),
    if: { properties: { style: { const: 'Pair' } } },
    else: {
        properties: { positions: { type: 'object', properties: { leftEye: false, rightEye: false } } },
        if: { properties: { style: { const: 'Lid' } } },
        then: { properties: { gaze: false, eyeDepth: false, highlight: false } }
    },
    // Removing a feature also removes its offset, so adding it again starts centred.
    allOf: Object.keys(faceDetails).map((feature) => ({
        anyOf: [
            { properties: { [feature]: true }, required: [feature] },
            { properties: { positions: { type: 'object', properties: { [feature]: false } } } }
        ]
    }))
};
export const worldObject = record({
    id,
    name,
    sketch,
    x: { type: 'number' },
    z: { type: 'number' },
    turns: integer(0, 3),
    forward: integer(0, 3),
    speed: integer(1, 16),
    solid: { type: 'boolean' },
    light: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
    rules: list(rule, 8)
}, {
    headingOffset: { type: 'number', minimum: -Math.PI / 4, maximum: Math.PI / 4 },
    libraryVersion: identifier,
    variationFamily: identifier,
    villagePart: { enum: villageParts },
    villageUse: { enum: villageUses },
    scale: { type: 'number', minimum: .5, maximum: 2 },
    height: { type: 'number', minimum: -32, maximum: 64 },
    pilotFit: record({ side: { enum: ['Auto', 'Left', 'Centre', 'Right'] }, grip: { enum: ['Auto', 'Low', 'High'] } }),
    rideFeel: { enum: rideFeels },
    travelDesign: {
        anyOf: [
            record({
                version: { const: 1 },
                gait: record({ kind: { enum: gaits }, tint: art.tint }, { painted: { const: true } })
            }, {
                wings: travelPart
            }),
            record({ version: { const: 1 }, wings: travelPart }, { wheels: wheelPair }),
            record({ version: { const: 1 }, wheels: wheelPair }, { wings: travelPart })
        ]
    },
    swimDesign: record({ version: { const: 1 }, heading: { enum: ['Left', 'Right'] } }, {
        fin: record({ ...art, ...mount })
    }),
    faceDesign,
    swim: record({
        mode: { enum: swimModes },
        personality: { enum: personalities },
        radius: integer(1, 50),
        route: list(record({ x: coordinate, z: coordinate, depth: { type: 'number', minimum: 0, maximum: 32 } }), 32)
    }, { schedule: swimScheduleSchema, homeDepth: { type: 'number', minimum: 0, maximum: 32 } }),
    disabledRules: list(record({ rule, missing: list(integer(0, 3), 4, 1) }, { position: integer(0, 7) }), 8),
    group: id,
    paintProperties: {
        type: 'object',
        minProperties: 1,
        propertyNames: { enum: palette.map((_, index) => String(index + 1)) },
        additionalProperties: { anyOf: [paintPropertiesSchema, record({ style: { enum: drawingStyles } })] }
    },
    surface: { const: 'Smooth' },
    surfaceEffects: {
        type: 'object',
        minProperties: 1,
        propertyNames: { enum: palette.map((_, index) => String(index + 1)) },
        additionalProperties: { enum: surfaceEffects }
    },
    material: { enum: Object.keys(materials) },
    camera: record({ block: integer(0, AREA * MAX_DEPTH - 1), yaw: integer(-180, 180), pitch: integer(-85, 85) }),
    cargo: { enum: ['Push', 'Lift'] },
    physics: record({
        weight: { type: 'number', minimum: 0.1, maximum: 10 },
        grip: { type: 'number', minimum: 0, maximum: 2 },
        restitution: { type: 'number', minimum: 0, maximum: 1 },
        gravity: { type: 'number', minimum: 0, maximum: 30 }
    }),
    behavior: record({
        kind: { enum: behaviors },
        range: integer(1, 50),
        spacing: integer(1, 50),
        target: { anyOf: [id, { const: '' }] },
        destination: { anyOf: [id, { const: '' }] },
        home: point,
        route: list(point, 32),
        effect: { enum: ['Light up', 'Open'] }
    }),
    parts: partsSchema,
    worldEffect: { enum: worldEffects },
    abilities: record({
        enabled: { ...list({ enum: abilities }, 12, 1), uniqueItems: true },
        horn: { type: 'boolean' },
        lights: { type: 'boolean' },
        sound: { enum: sounds },
        strength: integer(1, 20),
        axis: { enum: ['x', 'y', 'z'] },
        spin: integer(-360, 360),
        destination: { anyOf: [id, { const: '' }] },
        route: list(
            record({
                x: { type: 'number', minimum: -1000, maximum: 1000 },
                z: { type: 'number', minimum: -1000, maximum: 1000 }
            }),
            32
        )
    }, { rideable: { type: 'boolean' }, moveNearby: { const: true } })
});
export function landscapeRecord(required: Record<string, object>, optional: Record<string, object> = {}) {
    return {
        ...record({
            landscape: { enum: landscapes },
            size: { enum: sizes },
            seed: integer(0, 2147483647),
            night: { type: 'boolean' },
            weather: { enum: weatherChoices },
            ...required
        }, {
            dayCycleMinutes: { enum: dayLengths },
            season: { enum: seasons },
            iceWalking: { type: 'boolean' },
            ...optional
        }),
        anyOf: [
            { properties: { iceWalking: { const: false } } },
            { properties: { season: { const: 'Winter' } }, required: ['season'] }
        ]
    };
}
export const generationSchema = record({
    mountains: integer(0, 100),
    water: integer(0, 100),
    islands: integer(0, 100),
    vegetation: integer(0, 100),
    climate: { enum: climates }
}, {
    map: record({
        relief: list(integer(0, 4), AREA, AREA),
        biomes: list(integer(0, 4), AREA, AREA),
        blend: integer(0, 100)
    })
});
const objectiveFields = { object: id, points: integer(0, 999), item: { type: 'string', maxLength: 48 } };
const speech = { dialogue: { type: 'string', maxLength: 112 } };
const objective = {
    oneOf: [
        record({ ...objectiveFields, kind: { enum: objectives.filter((kind) => kind !== 'Craft') } }, speech),
        record({
            ...objectiveFields,
            kind: { const: 'Craft' },
            item: { anyOf: [name, { const: '' }] },
            ingredients: { ...list(name, 2, 2), uniqueItems: true }
        }, speech)
    ]
};
export const isWorldShape = new Ajv({ strict: true }).compile<FjordWorld>(record({
    version: { const: 1 },
    landscape: { const: 'cove' },
    id,
    name,
    sketch: drawing,
    objects: list(worldObject, 64)
}, {
    game: record({
        instructions: { type: 'string', maxLength: 180 },
        seconds: integer(0, 3600),
        teams: { type: 'boolean' },
        goal: integer(0, 99999),
        spawn: point,
        objectives: list(objective, 64)
    }, { outcome: { enum: outcomes }, diving: { type: 'boolean' }, quest: { type: 'boolean' }, rounds: integer(1, 9) }),
    terrain: landscapeRecord({
        fog: integer(0, 100),
        edits: {
            type: 'object',
            maxProperties: 65536,
            propertyNames: { pattern: '^-?[0-9]{1,4},-?[0-9]{1,3},-?[0-9]{1,4}$' },
            additionalProperties: { enum: terrainMaterials }
        }
    }, {
        generation: generationSchema
    })
}));
