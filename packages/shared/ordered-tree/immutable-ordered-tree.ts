export interface ImmutableOrderedTreeNode<T> {
    readonly item: T;
    readonly height: number;
    readonly left: ImmutableOrderedTreeNode<T> | null;
    readonly right: ImmutableOrderedTreeNode<T> | null;
}

/** Where the position a caller seeks lies from a held item: negative before it, zero at it, positive after it. */
export type ImmutableOrderedTreeLocate<T> = (held: T) => number;

/**
 * An AVL tree of immutable nodes: an update rebuilds only its search path and answers a new root, so every earlier
 * root still reads the tree as it was and a copy of the tree is a copy of its root. The item at `locate`'s position,
 * when the tree holds one, is replaced.
 */
export function insertImmutableOrderedTreeItem<T>(
    root: ImmutableOrderedTreeNode<T> | null,
    item: T,
    locate: ImmutableOrderedTreeLocate<T>
): ImmutableOrderedTreeNode<T> {
    if (root === null) {
        return createNode(item, null, null);
    }
    const side = locate(root.item);
    if (side === 0) {
        return createNode(item, root.left, root.right);
    }
    return balanceNode(
        side < 0
            ? createNode(root.item, insertImmutableOrderedTreeItem(root.left, item, locate), root.right)
            : createNode(root.item, root.left, insertImmutableOrderedTreeItem(root.right, item, locate))
    );
}

export function removeImmutableOrderedTreeItem<T>(
    root: ImmutableOrderedTreeNode<T> | null,
    locate: ImmutableOrderedTreeLocate<T>
): ImmutableOrderedTreeNode<T> | null {
    if (root === null) {
        return null;
    }
    const side = locate(root.item);
    if (side < 0) {
        return balanceNode(createNode(root.item, removeImmutableOrderedTreeItem(root.left, locate), root.right));
    }
    if (side > 0) {
        return balanceNode(createNode(root.item, root.left, removeImmutableOrderedTreeItem(root.right, locate)));
    }
    if (root.left === null || root.right === null) {
        return root.left ?? root.right;
    }
    return balanceNode(createNode(getFirstItem(root.right), root.left, removeFirstItem(root.right)));
}

export function getImmutableOrderedTreeItem<T>(
    root: ImmutableOrderedTreeNode<T> | null,
    locate: ImmutableOrderedTreeLocate<T>
): T | undefined {
    let current = root;
    while (current !== null) {
        const side = locate(current.item);
        if (side === 0) {
            return current.item;
        }
        current = side < 0 ? current.left : current.right;
    }
    return undefined;
}

/** The items after `locate`'s position, in order, read one at a time; a `locate` that answers negative reads all. */
export function* getImmutableOrderedTreeItemsAfter<T>(
    root: ImmutableOrderedTreeNode<T> | null,
    locate: ImmutableOrderedTreeLocate<T>
): Generator<T> {
    const path: ImmutableOrderedTreeNode<T>[] = [];
    let current = root;
    while (current !== null || path.length > 0) {
        while (current !== null) {
            if (locate(current.item) < 0) {
                path.push(current);
                current = current.left;
            }
            else {
                current = current.right;
            }
        }
        const next = path.pop();
        if (next === undefined) {
            return;
        }
        yield next.item;
        current = next.right;
    }
}

function getFirstItem<T>(root: ImmutableOrderedTreeNode<T>): T {
    return root.left === null ? root.item : getFirstItem(root.left);
}

function removeFirstItem<T>(root: ImmutableOrderedTreeNode<T>): ImmutableOrderedTreeNode<T> | null {
    return root.left === null
        ? root.right
        : balanceNode(createNode(root.item, removeFirstItem(root.left), root.right));
}

function createNode<T>(
    item: T,
    left: ImmutableOrderedTreeNode<T> | null,
    right: ImmutableOrderedTreeNode<T> | null
): ImmutableOrderedTreeNode<T> {
    return { item, left, right, height: 1 + Math.max(left?.height ?? 0, right?.height ?? 0) };
}

function balanceNode<T>(root: ImmutableOrderedTreeNode<T>): ImmutableOrderedTreeNode<T> {
    const difference = (root.left?.height ?? 0) - (root.right?.height ?? 0);
    if (difference > 1) {
        const left = root.left!;
        return rotateRight(
            (left.left?.height ?? 0) >= (left.right?.height ?? 0)
                ? root
                : createNode(root.item, rotateLeft(left), root.right)
        );
    }
    if (difference < -1) {
        const right = root.right!;
        return rotateLeft(
            (right.right?.height ?? 0) >= (right.left?.height ?? 0)
                ? root
                : createNode(root.item, root.left, rotateRight(right))
        );
    }
    return root;
}

function rotateLeft<T>(root: ImmutableOrderedTreeNode<T>): ImmutableOrderedTreeNode<T> {
    const right = root.right!;
    return createNode(right.item, createNode(root.item, root.left, right.left), right.right);
}

function rotateRight<T>(root: ImmutableOrderedTreeNode<T>): ImmutableOrderedTreeNode<T> {
    const left = root.left!;
    return createNode(left.item, left.left, createNode(root.item, left.right, root.right));
}
