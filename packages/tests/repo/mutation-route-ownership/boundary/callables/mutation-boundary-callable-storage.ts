import {
    asMutationAstNode,
    asMutationAstNodes,
    type MutationAstNode
} from '../../mutation-ast.ts';
import { unwrapCapabilityExpression } from '../capabilities/mutation-boundary-capability-ast.ts';
import type { CapabilityFlowAccess } from '../capabilities/mutation-boundary-capability-closures.ts';
import type { CallableAliasWrite, CallableResolution } from './mutation-boundary-callable-resolution.ts';

export interface CallablePatternWrite {
    readonly owner: MutationAstNode;
    readonly projection: readonly string[];
    readonly source: MutationAstNode | undefined;
    readonly targetKey: string;
}

export function readCallablePatternWrites(
    pattern: MutationAstNode | undefined,
    source: MutationAstNode | undefined,
    access: CapabilityFlowAccess,
    projection: readonly string[] = []
): readonly CallablePatternWrite[] {
    const node = unwrapCapabilityExpression(pattern);
    if (!node) {
        return [];
    }
    if (node.type === 'AssignmentPattern') {
        return readCallablePatternWrites(
            asMutationAstNode(node.left),
            source ?? asMutationAstNode(node.right),
            access,
            projection
        );
    }
    if (node.type === 'RestElement') {
        return readCallablePatternWrites(
            asMutationAstNode(node.argument),
            source,
            access,
            projection
        );
    }
    if (node.type === 'Identifier') {
        const targetKey = access.expressionKey(node);
        return targetKey ? [{ owner: node, projection, source, targetKey }] : [];
    }
    if (
        node.type === 'MemberExpression' ||
        node.type === 'OptionalMemberExpression'
    ) {
        const directKey = access.expressionKey(node);
        const objectKey = access.expressionKey(node.object);
        const targetKey = directKey || (objectKey ? `${objectKey}.*` : '');
        return targetKey
            ? [{ owner: rootIdentifier(node) ?? node, projection, source, targetKey }]
            : [];
    }
    if (node.type === 'ArrayPattern') {
        const elements = Array.isArray(node.elements) ? node.elements : [];
        return elements.flatMap((element, index) => {
            const item = asMutationAstNode(element);
            return item
                ? readCallablePatternWrites(item, source, access, [
                    ...projection,
                    String(index)
                ])
                : [];
        });
    }
    if (node.type !== 'ObjectPattern') {
        return [];
    }
    return asMutationAstNodes(node.properties).flatMap((property) => {
        if (property.type !== 'ObjectProperty') {
            return [];
        }
        const name = access.propertyName(property.key, property.computed === true);
        return name
            ? readCallablePatternWrites(asMutationAstNode(property.value), source, access, [
                ...projection,
                name
            ])
            : [];
    });
}

export function isCapturedCallableWrite(
    owner: MutationAstNode,
    writeNode: MutationAstNode,
    access: CapabilityFlowAccess
): boolean {
    const ownerFunction = access.ownerFunctionKey(owner);
    const writerFunction = access.functionKey(writeNode);
    return (
        !!ownerFunction && !!writerFunction && ownerFunction !== writerFunction
    );
}

export function appendCallableAlias(
    aliases: Map<string, CallableAliasWrite[]>,
    key: string,
    write: CallableAliasWrite
): void {
    if (!key) {
        return;
    }
    const writes = aliases.get(key) ?? [];
    writes.push(write);
    aliases.set(key, writes);
}

export function projectCallableResolution(
    resolution: CallableResolution,
    projection: readonly string[]
): CallableResolution {
    let current = resolution;
    for (const member of projection) {
        const next = current.members.get(member);
        if (!next) {
            return {
                localProvenance: current.localProvenance,
                members: new Map(),
                targets: new Map(),
                unresolved: current.localProvenance
            };
        }
        current = next;
    }
    return current;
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
