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

const MUTATION_AST_EXPRESSION_WRAPPERS: ReadonlySet<string> = new Set([
    'TSAsExpression',
    'TSTypeAssertion',
    'TypeCastExpression',
    'TSNonNullExpression',
    'ParenthesizedExpression'
]);

const MUTATION_AST_FUNCTION_TYPES: ReadonlySet<string> = new Set([
    'FunctionDeclaration',
    'FunctionExpression',
    'ArrowFunctionExpression',
    'ObjectMethod',
    'ClassMethod',
    'ClassPrivateMethod'
]);

export function decodeMutationAstNode(value: unknown): MutationAstNode | undefined {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as MutationAstNode : undefined;
}

export function asMutationAstNode(value: MutationAstValue): MutationAstNode | undefined {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value as MutationAstNode
        : undefined;
}

export function asMutationAstNodes(value: MutationAstValue): readonly MutationAstNode[] {
    return readMutationAstSlots(value).filter(isPresentMutationAstNode);
}

export function asTypedMutationAstNode(value: MutationAstValue): MutationAstNode | undefined {
    const node = asMutationAstNode(value);
    return typeof node?.type === 'string' ? node : undefined;
}

export function asTypedMutationAstNodes(value: MutationAstValue): readonly MutationAstNode[] {
    return readMutationAstValues(value).map(asTypedMutationAstNode).filter(isPresentMutationAstNode);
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

export function readMutationAstMemberName(node: MutationAstNode | undefined): string {
    return node?.type === 'MemberExpression' || node?.type === 'OptionalMemberExpression'
        ? readMutationAstName(node.property)
        : '';
}

export function readMutationAstPosition(node: MutationAstNode): number {
    return typeof node.start === 'number' ? node.start : Number.MAX_SAFE_INTEGER;
}

export function unwrapMutationAstExpression(node: MutationAstNode | undefined): MutationAstNode | undefined {
    return MUTATION_AST_EXPRESSION_WRAPPERS.has(node?.type ?? '')
        ? unwrapMutationAstExpression(asMutationAstNode(node?.expression))
        : node;
}

export function isMutationAstFunction(node: MutationAstNode | undefined): boolean {
    return node !== undefined && MUTATION_AST_FUNCTION_TYPES.has(node.type);
}

export function readMutationAstFunctionName(node: MutationAstNode): string {
    if (node.type === 'FunctionDeclaration') {
        return readMutationAstName(node.id);
    }
    if (node.type === 'ClassMethod' || node.type === 'ClassPrivateMethod' || node.type === 'ObjectMethod') {
        return readMutationAstName(node.key);
    }
    return readAssignedMutationAstFunction(node)
        ? readMutationAstName(node.type === 'VariableDeclarator' ? node.id : node.key)
        : '';
}

export function findMutationAstFunctions(value: MutationAstValue, name: string): readonly MutationAstNode[] {
    if (!name) {
        return [];
    }
    return findMutationAstNodes(value, (node) => readMutationAstFunctionName(node) === name).map((node) => readAssignedMutationAstFunction(node) ?? node);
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

export function findMutationAstNodes(
    value: MutationAstValue,
    predicate: (node: MutationAstNode) => boolean
): MutationAstNode[] {
    const found: MutationAstNode[] = [];
    walkMutationAst(value, (node) => {
        if (predicate(node)) {
            found.push(node);
        }
    });
    return found;
}

function readAssignedMutationAstFunction(node: MutationAstNode): MutationAstNode | undefined {
    const value = node.type === 'VariableDeclarator'
        ? asMutationAstNode(node.init)
        : node.type === 'ObjectProperty'
        ? asMutationAstNode(node.value)
        : undefined;
    return value?.type === 'ArrowFunctionExpression' || value?.type === 'FunctionExpression' ? value : undefined;
}

function isPresentMutationAstNode(node: MutationAstNode | undefined): node is MutationAstNode {
    return node !== undefined;
}
