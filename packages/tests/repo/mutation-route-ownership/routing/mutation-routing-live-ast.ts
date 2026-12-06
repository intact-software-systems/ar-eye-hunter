import {
    asMutationAstNode as asNode,
    readMutationAstName as readName,
    walkMutationAst,
    type MutationAstNode as AstNode,
    type MutationAstValue
} from '../mutation-ast.ts';
import { findAstNode } from './mutation-routing-call-graph.ts';

export function readBoundNames(value: MutationAstValue): ReadonlySet<string> {
    const names = new Set<string>();
    walkMutationAst(value, (node) => {
        if (node.type === 'Identifier') {
            names.add(readName(node));
        }
    });
    return names;
}

export function containsNode(value: MutationAstValue, expected: AstNode): boolean {
    return findAstNode(value, (node) => node === expected) !== undefined;
}

export function unwrap(value: AstNode | undefined): AstNode | undefined {
    if (
        value?.type === 'TSAsExpression' ||
        value?.type === 'TSTypeAssertion' ||
        value?.type === 'TypeCastExpression' ||
        value?.type === 'TSNonNullExpression' ||
        value?.type === 'ParenthesizedExpression'
    ) {
        return unwrap(asNode(value.expression));
    }
    return value;
}

export function isFunction(node: AstNode): boolean {
    return ['ArrowFunctionExpression', 'FunctionExpression'].includes(node.type);
}

export function readMemberName(node: AstNode | undefined): string {
    return node?.type === 'MemberExpression' ||
            node?.type === 'OptionalMemberExpression'
        ? readName(node.property)
        : '';
}
