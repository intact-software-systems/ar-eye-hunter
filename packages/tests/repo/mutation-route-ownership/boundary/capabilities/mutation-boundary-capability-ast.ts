import {
    asMutationAstNode,
    asMutationAstNodes,
    readMutationAstString,
    type MutationAstNode,
    type MutationAstValue
} from '../../mutation-ast.ts';

export function unwrapCapabilityExpression(
    value: MutationAstNode | undefined
): MutationAstNode | undefined {
    if (
        value?.type === 'TSAsExpression' || value?.type === 'TSTypeAssertion' ||
        value?.type === 'TypeCastExpression' || value?.type === 'TSNonNullExpression' ||
        value?.type === 'ParenthesizedExpression'
    ) {
        return unwrapCapabilityExpression(asMutationAstNode(value.expression));
    }
    return value;
}

export function readCapabilityLiteralString(value: MutationAstValue): string {
    const node = asMutationAstNode(value);
    if (!node) {
        return '';
    }
    if (node.type === 'StringLiteral') {
        return readMutationAstString(node) ?? '';
    }
    if (node.type === 'TemplateLiteral' && asMutationAstNodes(node.expressions).length === 0) {
        return asMutationAstNodes(node.quasis).map((part) => {
            const cooked = asMutationAstNode(part.value);
            return cooked && typeof cooked.cooked === 'string' ? cooked.cooked : '';
        }).join('');
    }
    return '';
}
