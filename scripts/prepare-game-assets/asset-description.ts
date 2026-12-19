import type { bbox } from '@gltf-transform/core';
import { Ajv } from 'ajv';

import { Either } from '../../packages/shared/resilience/Either.ts';

export interface SelectedAsset {
    readonly id: string;
    readonly budget: AssetBudget;
    readonly fullDetailOnly?: boolean;
    readonly separateVertexAttributes?: boolean;
}

export interface AssetDescription {
    readonly id: string;
    readonly budget: AssetBudget;
    readonly sourceRevision: string;
    readonly rights: string;
    readonly bounds: bbox;
    readonly pivot: 'base-centre';
    readonly animation?: AssetAnimation;
}

export interface AssetAnimation {
    readonly kind: 'rigid' | 'skinned';
    readonly clips: readonly string[];
    readonly attachments: readonly string[];
}

export interface AssetBudget {
    readonly bytes: number;
    readonly triangles: number;
    readonly materials: number;
    readonly textureSize?: number;
    readonly textureBytes?: number;
    readonly animationSeconds?: number;
    readonly joints?: number;
}

export const identifier = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const schema = new Ajv({ allErrors: true });
const text = { type: 'string', pattern: '\\S' };
const coordinate = { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number' } };
const limit = { type: 'integer', minimum: 1 };
const names = { type: 'array', uniqueItems: true, items: text };
const budget = {
    type: 'object',
    required: ['bytes', 'triangles', 'materials'],
    additionalProperties: false,
    dependencies: { textureSize: ['textureBytes'], textureBytes: ['textureSize'] },
    properties: {
        bytes: limit,
        triangles: limit,
        materials: limit,
        textureSize: limit,
        textureBytes: limit,
        animationSeconds: { type: 'number', exclusiveMinimum: 0 },
        joints: limit
    }
};

const isAssetSelection = schema.compile<SelectedAsset[]>({
    type: 'array',
    items: {
        type: 'object',
        required: ['id', 'budget'],
        additionalProperties: false,
        properties: {
            id: { type: 'string', pattern: identifier.source },
            budget,
            fullDetailOnly: { type: 'boolean' },
            separateVertexAttributes: { type: 'boolean' }
        }
    }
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
        animation: {
            type: 'object',
            required: ['kind', 'clips', 'attachments'],
            additionalProperties: false,
            properties: {
                kind: { enum: ['rigid', 'skinned'] },
                clips: { ...names, minItems: 1 },
                attachments: names
            }
        },
        bounds: {
            type: 'object',
            required: ['min', 'max'],
            additionalProperties: false,
            properties: { min: coordinate, max: coordinate }
        },
        budget
    }
});

export function decodeAssetSelection(selection: unknown): Either<string, SelectedAsset[]> {
    if (!isAssetSelection(selection)) {
        const issues = schema.errorsText(isAssetSelection.errors, { dataVar: 'selection' });
        return Either.ofLeft(`selection actual ${JSON.stringify(selection)}, expected ${issues}`);
    }
    const ids = new Set<string>();
    for (const { id } of selection) {
        if (ids.has(id)) {
            return Either.ofLeft(`selection actual duplicate ${id}, expected unique IDs`);
        }
        ids.add(id);
    }
    return Either.ofRight(selection.toSorted((a, b) => a.id < b.id ? -1 : 1));
}

export function decodeAssetDescription(
    description: unknown,
    selected: SelectedAsset
): Either<string, AssetDescription> {
    if (!isAssetDescription(description)) {
        const issues = schema.errorsText(isAssetDescription.errors, { dataVar: 'description' });
        return Either.ofLeft(`description actual ${JSON.stringify(description)}, expected ${issues}`);
    }
    if (description.id !== selected.id) {
        return Either.ofLeft(`description ID actual ${description.id}, expected ${selected.id}`);
    }
    return Either.ofRight(description);
}
