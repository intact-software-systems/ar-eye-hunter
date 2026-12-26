import { exposedFaces } from '../../drawing/exposed-faces.ts';
import { resolveFaceInk } from '../../drawing/extrusion.ts';
import type { SurfaceFinish } from '../../drawing/palette.ts';
import {
    composeDrawing,
    type Drawing,
    type DrawingLayer
} from '../../layers/drawing-layers.ts';
import type { BlockProjection } from '../../layers/projection/block-projections.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { connected } from '../patterns/pixel-pattern.ts';
import { resolvePaintFinish } from './paint-finish.ts';

export const finishFields = ['transparency', 'gloss', 'reflection'] as const;

export const finishScopes = ['One face', 'One block', 'Connected colour', 'Drawing layer'] as const;

export type FinishScope = typeof finishScopes[number];

export type MixedFinish = Readonly<Record<typeof finishFields[number] | 'effect', boolean> & { style?: true; }>;

type FinishPick = {
    readonly item: WorldObject;
    readonly view: BlockProjection;
    readonly source: Drawing | undefined;
    readonly point: number;
} & ({ readonly scope: FinishScope; } | { readonly scope: 'Brush'; readonly addresses: readonly number[]; });

export interface FinishArea {
    readonly item: WorldObject;
    readonly view: BlockProjection;
    readonly name: string;
    readonly addresses: readonly number[];
    readonly sample: SurfaceFinish;
    readonly issue: string;
    readonly mixed: MixedFinish;
    readonly custom: number;
}

export function resolveLockedLayer(source: Drawing | undefined) {
    return source?.layers?.find((layer) => layer.visible && layer.locked);
}

export function computeFinishOwners(source: Drawing | undefined, item: WorldObject, cells: Uint8Array) {
    if (!source?.layers || source.grid.some((ink, i) => ink !== item.sketch.grid[i])) {
        return;
    }
    const { owners } = composeDrawing(source.layers, 'owners');
    if (owners.length !== cells.length || cells.some((ink, i) => Boolean(ink) !== Boolean(owners[i]))) {
        return;
    }
    return owners;
}

export function computeFinishArea(pick: FinishPick): FinishArea {
    const { item, view, point, scope, source } = pick;
    const block = view.blocks[point];
    const sample = resolveFaceFinish(item, view, block * 6 + view.face);
    const mixed: { -readonly [K in keyof MixedFinish]: MixedFinish[K]; } = {
        effect: false,
        gloss: false,
        reflection: false,
        transparency: false
    };
    const blocked = (issue: string): FinishArea => ({
        item,
        view,
        name: scope,
        addresses: [],
        sample,
        mixed,
        custom: 0,
        issue
    });
    const needLayers = scope === 'Drawing layer' || !!resolveLockedLayer(source);
    if (scope === 'Drawing layer' && !source?.layers) {
        return blocked('No drawing layers in this draft. Add layers in Draw first.');
    }
    const owners = needLayers ? computeFinishOwners(source, item, view.volume.cells) : undefined;
    if (needLayers && !owners) {
        return blocked('The shape has changed. Restore the original shape to match the drawing layers.');
    }

    const addresses = scope === 'Brush' ? pick.addresses : selectFaces(pick, owners);
    const blocks = new Set(addresses.map((address) => Math.floor(address / 6)));
    const part = item.parts?.find((part) => (part.locked || part.hidden) && part.blocks.some((i) => blocks.has(i)));
    if (part) {
        return blocked('Unlock or show ' + part.name + ' first.');
    }
    let custom = 0;
    for (const address of addresses) {
        const layer = owners?.[Math.floor(address / 6)];
        if (layer?.locked) {
            return blocked('Unlock ' + layer.name + ' in Draw first.');
        }
        custom += Number(!!item.sketch.faceFinishes?.[address]);
        const current = resolveFaceFinish(item, view, address);
        if (current.properties.style !== sample.properties.style) {
            mixed.style = true;
        }
        mixed.effect ||= current.effect !== sample.effect;
        for (const field of finishFields) {
            mixed[field] ||= current.properties[field] !== sample.properties[field];
        }
    }
    const name = scope === 'Drawing layer' ? owners![block]!.name : scope;
    return { item, view, name, addresses, sample, issue: '', mixed, custom };
}

function selectFaces({ scope, view, point }: FinishPick, owners: readonly (DrawingLayer | undefined)[] | undefined) {
    const block = view.blocks[point];
    if (scope === 'One face') {
        return [block * 6 + view.face];
    }
    if (scope === 'Connected colour') {
        return Array.from(connected(view, point), (i) => view.blocks[i] * 6 + view.face);
    }
    const addresses: number[] = [];
    for (const { i, face } of exposedFaces(view.visible.cells)) {
        if (scope === 'One block' ? i === block : owners?.[block] === owners?.[i]) {
            addresses.push(i * 6 + face);
        }
    }
    return addresses;
}

export function resolveFaceFinish(item: WorldObject, view: BlockProjection, address: number) {
    return item.sketch.faceFinishes?.[address] ??
        resolvePaintFinish(item, resolveFaceInk(view.visible, Math.floor(address / 6), address % 6));
}
