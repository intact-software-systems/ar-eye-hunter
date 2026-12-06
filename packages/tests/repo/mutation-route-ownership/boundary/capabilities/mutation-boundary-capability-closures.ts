import {
    asMutationAstNode,
    asMutationAstNodes,
    type MutationAstNode,
    type MutationAstValue
} from '../../mutation-ast.ts';
import type { MutationBoundaryLexicalValues } from '../lexical/mutation-boundary-lexical-values.ts';
import { unwrapCapabilityExpression } from './mutation-boundary-capability-ast.ts';

export type FlowCapabilityMethod = Readonly<{
    capability: string;
    method: string;
}>;

export interface CapabilityFlowAccess {
    definitionKey(value: MutationAstValue): string;
    directMethod(value: MutationAstValue): FlowCapabilityMethod | undefined;
    expressionKey(value: MutationAstValue): string;
    fallbackMethod(key: string): FlowCapabilityMethod | undefined;
    functionKey(value: MutationAstValue): string;
    memberMethod(
        sourceKey: string,
        property: string
    ): FlowCapabilityMethod | undefined;
    ownerFunctionKey(value: MutationAstValue): string;
    propertyName(value: MutationAstValue, computed: boolean): string;
    readonly lexical: MutationBoundaryLexicalValues;
    staticTruth(value: MutationAstValue): boolean | undefined;
}

export interface FlowMethodSource {
    readonly direct?: FlowCapabilityMethod;
    readonly key: string;
}

export interface FlowPatternWrite {
    readonly owner: MutationAstNode;
    readonly source: FlowMethodSource;
    readonly targetKey: string;
}

export interface ClosureExecutionWrite extends FlowPatternWrite {
    readonly conditional: boolean;
    readonly position: number;
}

export function readFlowPatternWrites(
    pattern: MutationAstNode | undefined,
    value: MutationAstNode | undefined,
    access: CapabilityFlowAccess,
    sourceOverride?: FlowMethodSource
): readonly FlowPatternWrite[] {
    if (!pattern) {
        return [];
    }
    if (pattern.type === 'AssignmentPattern') {
        return readFlowPatternWrites(
            asMutationAstNode(pattern.left),
            asMutationAstNode(pattern.right),
            access
        );
    }
    if (pattern.type === 'RestElement') {
        return readFlowPatternWrites(
            asMutationAstNode(pattern.argument),
            value,
            access,
            sourceOverride
        );
    }
    if (pattern.type === 'Identifier') {
        const targetKey = access.expressionKey(pattern);
        const writes: FlowPatternWrite[] = [
            {
                owner: pattern,
                source: sourceOverride ?? readSource(value, access),
                targetKey
            }
        ];
        const object = unwrapCapabilityExpression(value);
        if (object?.type === 'ObjectExpression') {
            for (const property of asMutationAstNodes(object.properties)) {
                const name = access.propertyName(
                    property.key,
                    property.computed === true
                );
                if (!name) {
                    continue;
                }
                writes.push({
                    owner: pattern,
                    source: readSource(asMutationAstNode(property.value), access),
                    targetKey: `${targetKey}.${name}`
                });
            }
        }
        return writes;
    }
    if (
        pattern.type === 'MemberExpression' ||
        pattern.type === 'OptionalMemberExpression'
    ) {
        return [
            {
                owner: rootIdentifier(pattern) ?? pattern,
                source: sourceOverride ?? readSource(value, access),
                targetKey: access.expressionKey(pattern)
            }
        ];
    }
    if (pattern.type === 'ArrayPattern') {
        const elements = Array.isArray(pattern.elements) ? pattern.elements : [];
        const sourceElements = Array.isArray(value?.elements) ? value.elements : [];
        const sourceKey = sourceOverride?.key ?? access.expressionKey(value);
        return elements.flatMap((rawTarget, index) => {
            const target = asMutationAstNode(rawTarget);
            if (!target) {
                return [];
            }
            const directValue = asMutationAstNode(sourceElements[index]);
            return readFlowPatternWrites(
                target,
                directValue,
                access,
                directValue ? undefined : {
                    direct: access.memberMethod(sourceKey, String(index)),
                    key: sourceKey ? `${sourceKey}.${index}` : ''
                }
            );
        });
    }
    if (pattern.type !== 'ObjectPattern') {
        return [];
    }
    const writes: FlowPatternWrite[] = [];
    const sourceKey = sourceOverride?.key ?? access.expressionKey(value);
    for (const property of asMutationAstNodes(pattern.properties)) {
        if (property.type !== 'ObjectProperty') {
            continue;
        }
        const name = access.propertyName(property.key, property.computed === true);
        const target = asMutationAstNode(property.value);
        if (!name || !target) {
            continue;
        }
        writes.push(
            ...readFlowPatternWrites(target, undefined, access, {
                direct: access.memberMethod(sourceKey, name),
                key: sourceKey ? `${sourceKey}.${name}` : ''
            })
        );
    }
    return writes;
}

export function isCapturedFlowWrite(
    write: FlowPatternWrite,
    writeNode: MutationAstNode,
    access: CapabilityFlowAccess
): boolean {
    const owner = access.ownerFunctionKey(write.owner);
    const writer = access.functionKey(writeNode);
    return !!owner && !!writer && owner !== writer;
}

function readSource(
    value: MutationAstNode | undefined,
    access: CapabilityFlowAccess
): FlowMethodSource {
    return {
        direct: access.directMethod(value),
        key: access.expressionKey(value)
    };
}

function rootIdentifier(value: MutationAstNode): MutationAstNode | undefined {
    const node = unwrapCapabilityExpression(value);
    if (node?.type === 'Identifier') {
        return node;
    }
    if (
        node?.type === 'MemberExpression' ||
        node?.type === 'OptionalMemberExpression'
    ) {
        const object = asMutationAstNode(node.object);
        return object ? rootIdentifier(object) : undefined;
    }
    return undefined;
}
