import Ajv from 'ajv';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import { abilityConflict } from '../abilities/ability.ts';
import { computeLooseMounts } from '../drawing/block-mount.ts';
import {
    AREA,
    computeVolume,
    MAX_DEPTH
} from '../drawing/extrusion.ts';
import { validDrawing } from '../layers/drawing-layers.ts';
import { validFacePaint } from '../materials/face-paint.ts';
import { validateParts } from '../parts/part-selection.ts';
import { resolvedActions, SELF } from '../rules/object-rule.ts';
import { isAnimationAction } from '../rules/rule-actions.ts';
import { validateLinkedRules } from '../rules/validate-linked-rules.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import { isWorldShape, record } from '../world/geometry/is-world-shape.ts';
import { FILE_LIMIT, validateWorld } from '../world/world-file.ts';
import { externalReferences } from './placement/external-references.ts';

export interface LibraryVersion {
    readonly format: 1;
    readonly id: string;
    readonly parent: string;
    readonly folder: string;
    readonly description?: string;
    readonly kind: 'Draft' | 'Collection' | 'Creation' | 'World' | 'Game';
    readonly world: FjordWorld;
}

const identifier = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' };
const isEnvelope = new Ajv({ strict: true }).compile<LibraryVersion>(record({
    format: { const: 1 },
    id: identifier,
    parent: { anyOf: [identifier, { const: '' }] },
    folder: { type: 'string', pattern: '\\S', maxLength: 40 },
    kind: { enum: ['Creation', 'World', 'Game', 'Draft', 'Collection'] },
    world: { type: 'object' }
}, { description: { type: 'string', maxLength: 240 } }));

export function isVersion(value: unknown): value is LibraryVersion {
    if (!isEnvelope(value) || !isWorldShape(value.world) || value.parent === value.id) {
        return false;
    }
    if (new TextEncoder().encode(JSON.stringify(value)).length > FILE_LIMIT) {
        return false;
    }
    if (value.kind === 'Collection') {
        const { objects } = value.world;
        const anchor = objects[0]?.group;
        return objects.length > 1 && !!anchor && objects.some((item) => item.id === anchor) &&
            new Set(objects.map((item) => item.id)).size === objects.length &&
            objects.every((item) => item.group === anchor && isCreation({ ...value.world, objects: [item] }));
    }
    if (value.kind === 'Creation' || value.kind === 'Draft') {
        return isCreation(value.world, value.kind === 'Draft');
    }
    if (value.kind === 'Game' && !value.world.game) {
        return false;
    }
    return !externalReferences(value.world).length && !validateWorld(value.world).length;
}

// A creation has no landscape placement or external objects until the player chooses destinations.
export function isCreation(world: FjordWorld, draft = false) {
    if (
        world.objects.length !== 1 || world.game || world.terrain || !validDrawing(world.sketch) ||
        computeVolume(world.sketch).hidden ||
        (!draft &&
            (world.sketch.layers || world.sketch.grid.some(Boolean) || Object.keys(world.sketch.overrides).length))
    ) {
        return false;
    }
    const item = world.objects[0];
    const volume = computeVolume(item.sketch);
    const { needsFace, needsFin } = computeLooseMounts(item, volume.cells);
    if (
        !volume.count || !validFacePaint(item.sketch, volume.cells) ||
        needsFace || needsFin ||
        (item.camera && !volume.cells[item.camera.block]) ||
        Object.keys(item.sketch.overrides).some((key) => Number(key) >= AREA * MAX_DEPTH)
    ) {
        return false;
    }
    const ids = new Set([item.id, ...externalReferences(world)]);
    if (abilityConflict(item) || validateParts(item).length || validateLinkedRules(item, ids).length) {
        return false;
    }
    const settings = item.abilities;
    if (settings?.enabled.includes('Move') && !settings.route.length) {
        return false;
    }
    const portal = settings?.destination && settings.destination !== item.id;
    if (settings?.enabled.includes('Teleport') && !portal) {
        return false;
    }
    for (const action of resolvedActions(item)) {
        if (action.target !== SELF && action.target !== item.id) {
            continue;
        }
        if (action.kind === 'Teleport' && !portal) {
            return false;
        }
        if (
            isAnimationAction(action) &&
            !item.parts?.some((part) => part.id === action.name && part.clip)
        ) {
            return false;
        }
    }
    return true;
}

export function versionHeads(versions: readonly LibraryVersion[]) {
    const parents = new Set(versions.map((version) => version.parent));
    return versions.filter((version) => !parents.has(version.id));
}

export async function readVersionFile(file: File): Promise<Either<string, LibraryVersion>> {
    if (file.size > FILE_LIMIT) {
        return Either.ofLeft('Library files must fit in 4 MiB.');
    }
    try {
        const value: ApiJsonValue = JSON.parse(await file.text());
        if (isVersion(value)) {
            return Either.ofRight(value);
        }
    }
    catch {
        return Either.ofLeft('Cannot read this library file.');
    }
    return Either.ofLeft('This library file is invalid or unsupported.');
}
