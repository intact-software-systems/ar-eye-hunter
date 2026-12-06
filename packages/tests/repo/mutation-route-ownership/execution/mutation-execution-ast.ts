import type { MutationBoundaryLexicalValues } from '../boundary/lexical/mutation-boundary-lexical-values.ts';
import {
    asMutationAstNode,
    readMutationAstSlots,
    type MutationAstNode,
    type MutationAstValue
} from '../mutation-ast.ts';

export function readExactExecutionIterable(
    value: MutationAstValue,
    lexical: MutationBoundaryLexicalValues | undefined,
    resolving: Set<string>
): readonly (MutationAstNode | undefined)[] | undefined {
    const node = unwrapExecutionNode(asMutationAstNode(value));
    if (node?.type === 'ArrayExpression' || node?.type === 'TupleExpression') {
        return readMutationAstSlots(node.elements);
    }
    if (node?.type !== 'Identifier' || !lexical) {
        return undefined;
    }
    const key = lexical.bindings.identifierKey(node);
    if (!key || resolving.has(key)) {
        return undefined;
    }
    const resolved = lexical.resolveIdentifier(node);
    return !resolved.unresolved && resolved.values.length === 1
        ? readExactExecutionIterable(
            resolved.values[0],
            lexical,
            new Set(resolving).add(key)
        )
        : undefined;
}

export function isExecutionLoop(node: MutationAstNode | undefined): node is MutationAstNode {
    return !!node && [
        'DoWhileStatement',
        'ForInStatement',
        'ForOfStatement',
        'ForStatement',
        'WhileStatement'
    ].includes(node.type);
}

export function isExecutionFunction(node: MutationAstNode): boolean {
    return [
        'ArrowFunctionExpression',
        'FunctionDeclaration',
        'FunctionExpression',
        'ObjectMethod',
        'ClassMethod',
        'ClassPrivateMethod'
    ].includes(node.type);
}

export function unwrapExecutionNode(value: MutationAstNode | undefined): MutationAstNode | undefined {
    if (
        value?.type === 'TSAsExpression' || value?.type === 'TSTypeAssertion' ||
        value?.type === 'TypeCastExpression' || value?.type === 'TSNonNullExpression' ||
        value?.type === 'ParenthesizedExpression'
    ) {
        return unwrapExecutionNode(asMutationAstNode(value.expression));
    }
    return value;
}

export function readExecutionName(value: MutationAstValue): string | undefined {
    const node = asMutationAstNode(value);
    return node?.type === 'Identifier' && typeof node.name === 'string' ? node.name : undefined;
}
