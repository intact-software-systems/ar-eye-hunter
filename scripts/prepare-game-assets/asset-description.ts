import type { bbox } from '@gltf-transform/core';
import { Ajv } from 'ajv';

import { Either } from '../../packages/shared/resilience/Either.ts';

export interface AssetDescription {
    readonly id: string;
    readonly sourceRevision: string;
    readonly rights: string;
    readonly bounds: bbox;
    readonly pivot: 'base-centre';
    readonly budget: {
        readonly bytes: number;
        readonly triangles: number;
        readonly materials: number;
    };
}

export const identifier = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const schema = new Ajv({ allErrors: true });
const text = { type: 'string', pattern: '\\S' };
const coordinate = { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number' } };
const limit = { type: 'integer', minimum: 1 };

const isAssetSelection = schema.compile<string[]>({
    type: 'array',
    items: { type: 'string', pattern: identifier.source },
    uniqueItems: true
});

const isAssetDescription = schema.compile<AssetDescription>({
    type: 'object',
    required: ['id', 'sourceRevision', 'rights', 'bounds', 'pivot', 'budget'],
    additionalProperties: false,
    properties: {
        id: text,
        sourceRevision: text,
        rights: text,
        pivot: { const: 'base-centre' },
        bounds: {
            type: 'object',
            required: ['min', 'max'],
            additionalProperties: false,
            properties: { min: coordinate, max: coordinate }
        },
        budget: {
            type: 'object',
            required: ['bytes', 'triangles', 'materials'],
            additionalProperties: false,
            properties: { bytes: limit, triangles: limit, materials: limit }
        }
    }
});

export function decodeAssetSelection(selection: unknown): Either<string, string[]> {
    if (!isAssetSelection(selection)) {
        return Either.ofLeft(`selection actual ${JSON.stringify(selection)}, expected unique lowercase kebab-case IDs`);
    }
    return Either.ofRight(selection.toSorted());
}

export function decodeAssetDescription(description: unknown, id: string): Either<string, AssetDescription> {
    if (!isAssetDescription(description)) {
        const issues = schema.errorsText(isAssetDescription.errors, { dataVar: 'description' });
        return Either.ofLeft(`description actual ${JSON.stringify(description)}, expected ${issues}`);
    }
    if (description.id !== id) {
        return Either.ofLeft(`description ID actual ${description.id}, expected ${id}`);
    }
    return Either.ofRight(description);
}
