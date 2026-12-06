import { asMutationAstNode, type MutationAstNode } from '../../mutation-ast.ts';
import { unwrapCapabilityExpression } from '../capabilities/mutation-boundary-capability-ast.ts';
import type { MutationBoundaryLexicalValues } from './mutation-boundary-lexical-values.ts';

export interface InvocationPositionContext {
    readonly activeFunctionKey?: string;
    readonly invocationPosition?: number;
    readonly lexical: MutationBoundaryLexicalValues;
}

export function readInvocationCallablePosition(
    value: MutationAstNode | undefined,
    position: number,
    context: InvocationPositionContext
): number {
    const identifier = rootIdentifier(value);
    if (!identifier || !context.activeFunctionKey || context.invocationPosition === undefined) {
        return position;
    }
    const bindingFunction = context.lexical.bindings.identifierFunctionKey(identifier);
    return bindingFunction && bindingFunction !== context.activeFunctionKey
        ? context.invocationPosition
        : position;
}

function rootIdentifier(value: MutationAstNode | undefined): MutationAstNode | undefined {
    const node = unwrapCapabilityExpression(value);
    if (node?.type === 'Identifier') {
        return node;
    }
    if (node?.type === 'MemberExpression' || node?.type === 'OptionalMemberExpression') {
        return rootIdentifier(asMutationAstNode(node.object));
    }
    return undefined;
}
