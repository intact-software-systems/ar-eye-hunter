import { describe, expect, it } from 'vitest';

import {
    getImmutableOrderedTreeItem,
    getImmutableOrderedTreeItemsAfter,
    insertImmutableOrderedTreeItem,
    removeImmutableOrderedTreeItem,
    type ImmutableOrderedTreeLocate,
    type ImmutableOrderedTreeNode
} from '@shared/ordered-tree/immutable-ordered-tree.ts';

interface Row {
    readonly id: number;
    readonly label: string;
}

type RowTree = ImmutableOrderedTreeNode<Row> | null;

/** 1009 is prime, so the multiples of 7919 visit every id below it once, in no order a tree could lean on. */
const SCATTERED_IDS = Array.from({ length: 1_009 }, (_, index) => (index * 7_919) % 1_009);
const ASCENDING_IDS = Array.from({ length: 1_009 }, (_, index) => index);

function locateId(id: number): ImmutableOrderedTreeLocate<Row> {
    return (held) => id - held.id;
}

function locateAfterId(id: number): ImmutableOrderedTreeLocate<Row> {
    return (held) => id < held.id ? -1 : 1;
}

function locateBeforeAll(): number {
    return -1;
}

function insertRow(root: RowTree, id: number, label = `row-${id}`): RowTree {
    return insertImmutableOrderedTreeItem(root, { id, label }, locateId(id));
}

function toTree(ids: readonly number[]): RowTree {
    return ids.reduce<RowTree>((root, id) => insertRow(root, id), null);
}

function toIds(root: RowTree): number[] {
    return [...getImmutableOrderedTreeItemsAfter(root, locateBeforeAll)].map((row) => row.id);
}

/** Every node's recorded height and the height its children give it, and whether its sides differ by more than one. */
function readShape(root: RowTree): { readonly height: number; readonly balanced: boolean; readonly heightsHold: boolean; } {
    if (root === null) {
        return { height: 0, balanced: true, heightsHold: true };
    }
    const left = readShape(root.left);
    const right = readShape(root.right);
    const height = 1 + Math.max(left.height, right.height);
    return {
        height,
        balanced: left.balanced && right.balanced && Math.abs(left.height - right.height) <= 1,
        heightsHold: left.heightsHold && right.heightsHold && root.height === height
    };
}

describe('the immutable ordered tree', () => {
    it('reads its items in the caller\'s order, whatever order they were inserted in', () => {
        expect(toIds(toTree(SCATTERED_IDS))).toEqual(ASCENDING_IDS);
    });

    it('replaces the item at the position an insert locates', () => {
        const root = insertRow(toTree([1, 2, 3]), 2, 'replaced');

        expect([...getImmutableOrderedTreeItemsAfter(root, locateBeforeAll)])
            .toEqual([{ id: 1, label: 'row-1' }, { id: 2, label: 'replaced' }, { id: 3, label: 'row-3' }]);
    });

    it('gets the item at a position, and nothing where the tree holds none', () => {
        const root = toTree(SCATTERED_IDS);

        expect({
            held: getImmutableOrderedTreeItem(root, locateId(700)),
            absent: getImmutableOrderedTreeItem(root, locateId(1_009)),
            empty: getImmutableOrderedTreeItem(null, locateId(1))
        }).toEqual({ held: { id: 700, label: 'row-700' }, absent: undefined, empty: undefined });
    });

    it('reads on after a position, whether the tree holds an item there or not', () => {
        const root = toTree([10, 20, 30, 40]);

        expect({
            afterHeld: [...getImmutableOrderedTreeItemsAfter(root, locateAfterId(20))].map((row) => row.id),
            afterAbsent: [...getImmutableOrderedTreeItemsAfter(root, locateAfterId(25))].map((row) => row.id),
            afterLast: [...getImmutableOrderedTreeItemsAfter(root, locateAfterId(40))].map((row) => row.id),
            empty: [...getImmutableOrderedTreeItemsAfter(null, locateBeforeAll)]
        }).toEqual({ afterHeld: [30, 40], afterAbsent: [30, 40], afterLast: [], empty: [] });
    });

    it('reads one item at a time: a reader that stops early visits no more of the tree than its path', () => {
        const visited: number[] = [];
        const root = toTree(ASCENDING_IDS);
        const locate: ImmutableOrderedTreeLocate<Row> = (held) => {
            visited.push(held.id);
            return -1;
        };

        const [first] = getImmutableOrderedTreeItemsAfter(root, locate);

        expect({ first: first.id, visitedAtMost: visited.length <= root!.height }).toEqual({ first: 0, visitedAtMost: true });
    });

    it('removes a leaf, a node with one child and a node with two, and leaves the order of the rest', () => {
        const root = toTree(SCATTERED_IDS);
        const removedIds = SCATTERED_IDS.filter((_, index) => index % 3 === 0);

        const left = removedIds.reduce<RowTree>((tree, id) => removeImmutableOrderedTreeItem(tree, locateId(id)), root);

        expect(toIds(left)).toEqual(ASCENDING_IDS.filter((id) => !removedIds.includes(id)));
    });

    it('removes nothing at a position the tree holds no item at, and empties to null', () => {
        const root = toTree([1, 2, 3]);

        const untouched = removeImmutableOrderedTreeItem(root, locateId(4));
        const emptied = [1, 2, 3].reduce<RowTree>((tree, id) => removeImmutableOrderedTreeItem(tree, locateId(id)), root);

        expect({ untouched: toIds(untouched), emptied, fromEmpty: removeImmutableOrderedTreeItem(null, locateId(1)) })
            .toEqual({ untouched: [1, 2, 3], emptied: null, fromEmpty: null });
    });

    it.each([
        ['ascending', ASCENDING_IDS],
        ['descending', [...ASCENDING_IDS].reverse()],
        ['scattered', SCATTERED_IDS]
    ])('stays balanced through %s inserts and through the removal of every other item', (_order, ids) => {
        const full = toTree(ids);
        const halved = ids.filter((_, index) => index % 2 === 0)
            .reduce<RowTree>((tree, id) => removeImmutableOrderedTreeItem(tree, locateId(id)), full);

        // An AVL tree of n items is lower than 1.44 * log2(n + 2): at most 14 high for 1,009 items and 12 for 504.
        expect({ full: readShape(full), halved: readShape(halved) }).toEqual({
            full: { height: expect.toSatisfy((height: number) => height <= 14), balanced: true, heightsHold: true },
            halved: { height: expect.toSatisfy((height: number) => height <= 12), balanced: true, heightsHold: true }
        });
    });

    it('leaves every earlier root reading the tree as it was', () => {
        const first = toTree([1, 2, 3, 4, 5]);
        const second = insertRow(insertRow(first, 6), 3, 'replaced');
        const third = removeImmutableOrderedTreeItem(removeImmutableOrderedTreeItem(second, locateId(1)), locateId(4));

        expect({
            first: [...getImmutableOrderedTreeItemsAfter(first, locateBeforeAll)].map((row) => row.label),
            second: [...getImmutableOrderedTreeItemsAfter(second, locateBeforeAll)].map((row) => row.label),
            third: [...getImmutableOrderedTreeItemsAfter(third, locateBeforeAll)].map((row) => row.label)
        }).toEqual({
            first: ['row-1', 'row-2', 'row-3', 'row-4', 'row-5'],
            second: ['row-1', 'row-2', 'replaced', 'row-4', 'row-5', 'row-6'],
            third: ['row-2', 'replaced', 'row-5', 'row-6']
        });
    });

    it('a read begun on a root goes on reading that root while later roots are made from it', () => {
        const root = toTree([1, 2, 3, 4]);
        const read = getImmutableOrderedTreeItemsAfter(root, locateBeforeAll);
        const firstId = read.next().value.id;

        removeImmutableOrderedTreeItem(root, locateId(3));
        insertRow(root, 0);

        expect([firstId, ...[...read].map((row) => row.id)]).toEqual([1, 2, 3, 4]);
    });
});
