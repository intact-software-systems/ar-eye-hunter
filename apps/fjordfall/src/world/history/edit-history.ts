import type { Drawing } from '../../layers/drawing-layers.ts';
import { type ChangedBlocks } from '../../materials/changed-blocks.ts';
import { type FjordWorld, type WorldObject } from '../fjord-world.ts';
import { historyLimit } from '../storage/workspace-size.ts';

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
}
