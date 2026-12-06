import {
    asMutationAstNode,
    asMutationAstNodes,
    MUTATION_AST_METADATA_KEYS,
    type MutationAstNode,
    type MutationAstValue
} from '../../mutation-ast.ts';
import { unwrapCapabilityExpression } from '../capabilities/mutation-boundary-capability-ast.ts';
import type { CapabilityFlowAccess } from '../capabilities/mutation-boundary-capability-closures.ts';
import type { LocalCallableDefinition } from './mutation-boundary-callable-resolution.ts';

export function discoverLocalCallables(
    program: MutationAstNode,
    programKey: string,
    access: CapabilityFlowAccess
): readonly LocalCallableDefinition[] {
    const definitions = new Map<string, LocalCallableDefinition>();
    const scan = (value: MutationAstValue, parentFunctionKey: string): void => {
        if (!value || typeof value !== 'object') {
            return;
        }
        if (Array.isArray(value)) {
            for (const child of value) {
                scan(child, parentFunctionKey);
            }
            return;
        }
        const node = value as MutationAstNode;
        if (node.type === 'VariableDeclarator') {
            const reference = access.expressionKey(node.id);
            const init = unwrapCapabilityExpression(asMutationAstNode(node.init));
            if (init && isFunction(init)) {
                recordFunction(init, reference, readPosition(node), parentFunctionKey, definitions, access);
            }
            else if (init?.type === 'ObjectExpression') {
                recordObjectFunctions(
                    init,
                    reference,
                    readPosition(node),
                    parentFunctionKey,
                    definitions,
                    access
                );
            }
        }
        if (isFunction(node)) {
            const functionKey = access.functionKey(node);
            const reference = node.type === 'FunctionDeclaration'
                ? access.expressionKey(node.id)
                : access.definitionKey(node);
            recordFunction(
                node,
                reference,
                node.type === 'FunctionDeclaration' ? Number.NEGATIVE_INFINITY : readPosition(node),
                parentFunctionKey,
                definitions,
                access
            );
            for (const [key, child] of Object.entries(node)) {
                if (!MUTATION_AST_METADATA_KEYS.has(key)) {
                    scan(child, functionKey);
                }
            }
            return;
        }
        for (const [key, child] of Object.entries(node)) {
            if (!MUTATION_AST_METADATA_KEYS.has(key)) {
                scan(child, parentFunctionKey);
            }
        }
    };
    scan(program, programKey);
    return [...definitions.values()];
}

export function indexCallableReferences(
    definitions: readonly LocalCallableDefinition[]
): ReadonlyMap<string, readonly LocalCallableDefinition[]> {
    const references = new Map<string, LocalCallableDefinition[]>();
    for (const definition of definitions) {
        for (const reference of definition.references.keys()) {
            const candidates = references.get(reference) ?? [];
            candidates.push(definition);
            references.set(reference, candidates);
        }
    }
    return references;
}

function recordObjectFunctions(
    object: MutationAstNode,
    reference: string,
    availableAt: number,
    parentFunctionKey: string,
    definitions: Map<string, LocalCallableDefinition>,
    access: CapabilityFlowAccess
): void {
    if (!reference) {
        return;
    }
    for (const property of asMutationAstNodes(object.properties)) {
        const name = access.propertyName(property.key, property.computed === true);
        const value = property.type === 'ObjectMethod' ? property : unwrapCapabilityExpression(asMutationAstNode(property.value));
        if (!name || !value || !isFunction(value)) {
            continue;
        }
        recordFunction(
            value,
            `${reference}.${name}`,
            availableAt,
            parentFunctionKey,
            definitions,
            access
        );
    }
}

function recordFunction(
    node: MutationAstNode,
    reference: string,
    availableAt: number,
    parentFunctionKey: string,
    definitions: Map<string, LocalCallableDefinition>,
    access: CapabilityFlowAccess
): void {
    const functionKey = access.functionKey(node);
    const current = definitions.get(functionKey);
    const references = new Map(current?.references);
    if (reference) {
        references.set(reference, Math.min(references.get(reference) ?? availableAt, availableAt));
    }
    definitions.set(functionKey, {
        functionKey,
        node,
        parentFunctionKey: current?.parentFunctionKey ?? parentFunctionKey,
        references
    });
}

function isFunction(node: MutationAstNode | undefined): boolean {
    return !!node && [
        'ArrowFunctionExpression',
        'FunctionDeclaration',
        'FunctionExpression',
        'ObjectMethod',
        'ClassMethod',
        'ClassPrivateMethod'
    ].includes(node.type);
}

function readPosition(node: MutationAstNode): number {
    return typeof node.start === 'number' ? node.start : Number.MAX_SAFE_INTEGER;
}
