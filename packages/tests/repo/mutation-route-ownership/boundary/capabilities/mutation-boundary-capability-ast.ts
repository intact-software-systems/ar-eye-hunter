import {
    asMutationAstNode,
    asMutationAstNodes,
    readMutationAstString,
    type MutationAstValue
} from '../../mutation-ast.ts';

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
