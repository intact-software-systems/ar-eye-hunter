import type { Drawing } from '../../layers/drawing-layers.ts';
import type { ChangedBlocks } from '../../materials/changed-blocks.ts';
import type { FjordWorld, WorldObject } from '../fjord-world.ts';
import { historyLimit } from '../storage/workspace-size.ts';
import type { StudioView } from '../studio-view.ts';

export class History<T> {
    readonly past: T[] = [];
    readonly future: T[] = [];

    peek(redo: boolean) {
        return (redo ? this.future : this.past).at(-1);
    }

    record(value: T) {
        this.past.push(value);
        if (this.past.length > historyLimit) {
            this.past.shift();
        }
        this.future.length = 0;
    }

    step(redo: boolean, current: T) {
        const previous = (redo ? this.future : this.past).pop();
        if (previous !== undefined) {
            (redo ? this.past : this.future).push(current);
        }
        return previous;
    }
}

export interface WorldEdit {
    readonly world: FjordWorld;
    readonly expected: FjordWorld;
    readonly replacedSketch?: Drawing;
    readonly blocks?: ChangedBlocks;
    superseded?: boolean;
}
export interface DrawingEdit {
    readonly sketch: Drawing;
    readonly expected: Drawing;
    superseded?: boolean;
}
export interface DraftEdit {
    readonly draft: WorldObject;
    readonly draftSource: Drawing;
    readonly selectedPart: string | undefined;
}

export function draftEdit({ draft, draftSource, partTool }: StudioView): DraftEdit | undefined {
    if (!draft || !draftSource) {
        return;
    }
    const selectedPart = partTool?.object === draft.id && !partTool.animating ? partTool.part : undefined;
    return { draft, draftSource, selectedPart };
}
