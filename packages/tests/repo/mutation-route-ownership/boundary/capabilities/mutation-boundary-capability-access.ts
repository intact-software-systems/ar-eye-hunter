import { readExactStaticString } from '../../execution/mutation-static-semantics.ts';
import {
    asMutationAstNode,
    readMutationAstName,
    readMutationAstString,
    type MutationAstNode,
    type MutationAstValue
} from '../../mutation-ast.ts';
import type { MutationBoundaryLexicalBindings } from '../lexical/mutation-boundary-lexical-bindings.ts';
import type { MutationBoundaryLexicalValues } from '../lexical/mutation-boundary-lexical-values.ts';
import {
    readCapabilityLiteralString,
    unwrapCapabilityExpression
} from './mutation-boundary-capability-ast.ts';
import type { FlowCapabilityMethod } from './mutation-boundary-capability-flow.ts';
import type { CapabilityTypeResolver, CapabilityTypeShape } from './mutation-boundary-capability-types.ts';
import type { CapabilityValueResolver } from './mutation-boundary-capability-values.ts';

export interface CapabilityBindingAnalysis {
    readonly resolver: CapabilityTypeResolver;
    readonly values: CapabilityValueResolver;
    readonly bindings: MutationBoundaryLexicalBindings;
    readonly lexical: MutationBoundaryLexicalValues;
    readonly receivers: Map<string, string>;
    readonly methods: Map<string, FlowCapabilityMethod>;
    readonly shapes: Map<string, CapabilityTypeShape>;
    readonly strings: Map<string, string>;
}

export function readDirectCapabilityMethod(
    value: MutationAstValue,
    analysis: CapabilityBindingAnalysis
): FlowCapabilityMethod | undefined {
    const node = unwrapCapabilityExpression(asMutationAstNode(value));
    if (
        node?.type !== 'MemberExpression' &&
        node?.type !== 'OptionalMemberExpression'
    ) {
        return undefined;
    }
    const method = readCapabilityPropertyName(
        node.property,
        node.computed === true,
        analysis
    );
    const capability = analysis.receivers.get(
        capabilityExpressionKey(node.object, analysis)
    );
    return capability ? { capability, method: method || '<unknown>' } : undefined;
}

export function readCapabilityMethod(
    value: MutationAstValue,
    analysis: CapabilityBindingAnalysis
): FlowCapabilityMethod | undefined {
    const node = unwrapCapabilityExpression(asMutationAstNode(value));
    if (!node) {
        return undefined;
    }
    const existing = analysis.methods.get(
        capabilityExpressionKey(node, analysis)
    );
    if (existing) {
        return existing;
    }
    if (
        node.type !== 'MemberExpression' &&
        node.type !== 'OptionalMemberExpression'
    ) {
        return undefined;
    }
    const capability = analysis.receivers.get(
        capabilityExpressionKey(node.object, analysis)
    );
    const method = readCapabilityPropertyName(
        node.property,
        node.computed === true,
        analysis
    );
    return capability ? { capability, method: method || '<unknown>' } : undefined;
}

export function capabilityExpressionKey(
    value: MutationAstValue,
    analysis: CapabilityBindingAnalysis
): string {
    const node = unwrapCapabilityExpression(asMutationAstNode(value));
    if (!node) {
        return '';
    }
    if (node.type === 'Identifier') {
        return analysis.bindings.identifierKey(node);
    }
    if (node.type === 'ThisExpression') {
        return analysis.bindings.thisKey(node);
    }
    if (
        node.type !== 'MemberExpression' &&
        node.type !== 'OptionalMemberExpression'
    ) {
        return '';
    }
    const object = capabilityExpressionKey(node.object, analysis);
    const property = readCapabilityPropertyName(
        node.property,
        node.computed === true,
        analysis
    );
    return object && property ? `${object}.${property}` : '';
}

export function readCapabilityPropertyName(
    value: MutationAstValue,
    computed: boolean,
    analysis: CapabilityBindingAnalysis
): string {
    const node = asMutationAstNode(value);
    if (!node) {
        return '';
    }
    if (node.type === 'StringLiteral') {
        return readMutationAstString(node) ?? '';
    }
    if (node.type === 'NumericLiteral' && typeof node.value === 'number') {
        return String(node.value);
    }
    if (node.type === 'PrivateName') {
        return readMutationAstName(node.id);
    }
    if (node.type === 'Identifier') {
        return computed ? readExactStaticString(node, analysis.lexical) : readMutationAstName(node);
    }
    return computed ? readExactStaticString(node, analysis.lexical) : readCapabilityLiteralString(node);
}

export function isCapabilityFunction(node: MutationAstNode): boolean {
    return [
        'FunctionDeclaration',
        'FunctionExpression',
        'ArrowFunctionExpression',
        'ObjectMethod',
        'ClassMethod',
        'ClassPrivateMethod'
    ].includes(node.type);
}

export function setCapability(
    map: Map<string, string>,
    key: string,
    value: string
): boolean {
    if (!key || !value || map.get(key) === value) {
        return false;
    }
    map.set(key, value);
    return true;
}

export function setCapabilityMethod(
    methods: Map<string, FlowCapabilityMethod>,
    key: string,
    value: FlowCapabilityMethod
): boolean {
    const current = methods.get(key);
    if (
        !key ||
        (current?.capability === value.capability &&
            current.method === value.method)
    ) {
        return false;
    }
    methods.set(key, value);
    return true;
}
