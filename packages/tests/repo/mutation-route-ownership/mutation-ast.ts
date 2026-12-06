export type MutationAstValue =
    | MutationAstRecord
    | readonly MutationAstValue[]
    | string
    | number
    | bigint
    | boolean
    | null
    | undefined;

export interface MutationAstRecord {
    readonly [key: string]: MutationAstValue;
}

export interface MutationAstNode extends MutationAstRecord {
    readonly type: string;
}

export const MUTATION_AST_METADATA_KEYS: ReadonlySet<string> = new Set(['loc', 'start', 'end', 'comments', 'tokens']);

export function decodeMutationAstNode(value: unknown): MutationAstNode | undefined {
    return typeof value === 'object' ? asMutationAstNode(value as MutationAstValue) : undefined;
}

export function asMutationAstNode(value: MutationAstValue): MutationAstNode | undefined {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value as MutationAstNode
        : undefined;
}

export function asMutationAstNodes(value: MutationAstValue): readonly MutationAstNode[] {
    return readMutationAstSlots(value).filter(isMutationAstNode);
}

export function asTypedMutationAstNode(value: MutationAstValue): MutationAstNode | undefined {
    const node = asMutationAstNode(value);
    return typeof node?.type === 'string' ? node : undefined;
}

export function asTypedMutationAstNodes(value: MutationAstValue): readonly MutationAstNode[] {
    return readMutationAstValues(value).map(asTypedMutationAstNode).filter(isMutationAstNode);
}

export function readMutationAstSlots(value: MutationAstValue): readonly (MutationAstNode | undefined)[] {
    return readMutationAstValues(value).map(asMutationAstNode);
}

export function readMutationAstValues(value: MutationAstValue): readonly MutationAstValue[] {
    return Array.isArray(value) ? value : [];
}

export function readMutationAstName(value: MutationAstValue): string {
    const node = asMutationAstNode(value);
    return node && typeof node.name === 'string' ? node.name : '';
}

export function readMutationAstString(value: MutationAstValue): string | undefined {
    const node = asMutationAstNode(value);
    return node && typeof node.value === 'string' ? node.value : undefined;
}

export function readMutationAstNumber(value: MutationAstValue): number | undefined {
    const node = asMutationAstNode(value);
    return node?.type === 'NumericLiteral' && typeof node.value === 'number' ? node.value : undefined;
}

export function walkMutationAst(value: MutationAstValue, visit: (node: MutationAstNode) => void): void {
    if (Array.isArray(value)) {
        for (const item of value) {
            walkMutationAst(item, visit);
        }
        return;
    }
    const node = asMutationAstNode(value);
    if (!node) {
        return;
    }
    if (typeof node.type === 'string') {
        visit(node);
    }
    for (const [key, child] of Object.entries(node)) {
        if (!MUTATION_AST_METADATA_KEYS.has(key)) {
            walkMutationAst(child, visit);
        }
    }
}

function isMutationAstNode(node: MutationAstNode | undefined): node is MutationAstNode {
    return node !== undefined;
}
