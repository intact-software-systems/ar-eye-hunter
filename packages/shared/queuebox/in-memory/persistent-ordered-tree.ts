export namespace PersistentOrderedTree {
    export interface Node<T> {
        readonly item: T;
        readonly height: number;
        readonly left: Node<T> | null;
        readonly right: Node<T> | null;
    }

    /** Where the position a caller seeks lies from a held item: negative before it, zero at it, positive after it. */
    export type Locate<T> = (held: T) => number;
}

/**
 * An AVL tree of immutable nodes: an update rebuilds only its search path and answers a new root, so every earlier
 * root still reads the tree as it was and a copy of the tree is a copy of its root. The item at `locate`'s position,
 * when the tree holds one, is replaced.
 */
export function insertPersistentOrderedTreeItem<T>(
    root: PersistentOrderedTree.Node<T> | null,
    item: T,
    locate: PersistentOrderedTree.Locate<T>
): PersistentOrderedTree.Node<T> {
    if (root === null) {
        return createNode(item, null, null);
    }
    const side = locate(root.item);
    if (side === 0) {
        return createNode(item, root.left, root.right);
    }
    return balanceNode(
        side < 0
            ? createNode(root.item, insertPersistentOrderedTreeItem(root.left, item, locate), root.right)
            : createNode(root.item, root.left, insertPersistentOrderedTreeItem(root.right, item, locate))
    );
}

export function removePersistentOrderedTreeItem<T>(
    root: PersistentOrderedTree.Node<T> | null,
    locate: PersistentOrderedTree.Locate<T>
): PersistentOrderedTree.Node<T> | null {
    if (root === null) {
        return null;
    }
    const side = locate(root.item);
    if (side < 0) {
        return balanceNode(createNode(root.item, removePersistentOrderedTreeItem(root.left, locate), root.right));
    }
    if (side > 0) {
        return balanceNode(createNode(root.item, root.left, removePersistentOrderedTreeItem(root.right, locate)));
    }
    if (root.left === null || root.right === null) {
        return root.left ?? root.right;
    }
    return balanceNode(createNode(getFirstItem(root.right), root.left, removeFirstItem(root.right)));
}

export function getPersistentOrderedTreeItem<T>(
    root: PersistentOrderedTree.Node<T> | null,
    locate: PersistentOrderedTree.Locate<T>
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
export function* getPersistentOrderedTreeItemsAfter<T>(
    root: PersistentOrderedTree.Node<T> | null,
    locate: PersistentOrderedTree.Locate<T>
): Generator<T> {
    const path: PersistentOrderedTree.Node<T>[] = [];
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

function getFirstItem<T>(root: PersistentOrderedTree.Node<T>): T {
    return root.left === null ? root.item : getFirstItem(root.left);
}

function removeFirstItem<T>(root: PersistentOrderedTree.Node<T>): PersistentOrderedTree.Node<T> | null {
    return root.left === null
        ? root.right
        : balanceNode(createNode(root.item, removeFirstItem(root.left), root.right));
}

function createNode<T>(
    item: T,
    left: PersistentOrderedTree.Node<T> | null,
    right: PersistentOrderedTree.Node<T> | null
): PersistentOrderedTree.Node<T> {
    return { item, left, right, height: 1 + Math.max(left?.height ?? 0, right?.height ?? 0) };
}

function balanceNode<T>(root: PersistentOrderedTree.Node<T>): PersistentOrderedTree.Node<T> {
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

function rotateLeft<T>(root: PersistentOrderedTree.Node<T>): PersistentOrderedTree.Node<T> {
    const right = root.right!;
    return createNode(right.item, createNode(root.item, root.left, right.left), right.right);
}

function rotateRight<T>(root: PersistentOrderedTree.Node<T>): PersistentOrderedTree.Node<T> {
    const left = root.left!;
    return createNode(left.item, left.left, createNode(root.item, left.right, root.right));
}
