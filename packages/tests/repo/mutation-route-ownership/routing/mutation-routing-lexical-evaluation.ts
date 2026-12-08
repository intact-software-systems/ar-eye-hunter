import { existsSync } from 'node:fs';
import path from 'node:path';

import { createMutationBoundaryLexicalValues, type MutationBoundaryLexicalValues } from '../boundary/lexical/mutation-boundary-lexical-values.ts';
import {
    asMutationAstNode,
    asMutationAstNodes,
    readMutationAstMemberName,
    readMutationAstName,
    readMutationAstString,
    unwrapMutationAstExpression,
    type MutationAstNode
} from '../mutation-ast.ts';
import { findAstNode } from './mutation-routing-call-graph.ts';
import { UNKNOWN_REGISTRATION_TYPES, type RegistrationTypeCollection } from './mutation-routing-registration-predicate.ts';

export type MutationRoutingProgramLoader = (
    filePath: string
) => MutationAstNode | undefined;

export interface RoutingLexicalEvaluationContext {
    readonly program: MutationAstNode;
    readonly filePath: string;
    readonly lexical: MutationBoundaryLexicalValues;
    readonly loadProgram: MutationRoutingProgramLoader;
    readonly evaluate: (
        value: MutationAstNode | undefined,
        program: MutationAstNode,
        filePath: string,
        lexical: MutationBoundaryLexicalValues,
        resolving: Set<string>
    ) => RegistrationTypeCollection;
}

export function evaluateLexicalIdentifier(
    node: MutationAstNode,
    context: RoutingLexicalEvaluationContext,
    resolving: Set<string>
): RegistrationTypeCollection {
    const name = readMutationAstName(node);
    const binding = context.lexical.bindings.identifierKey(node);
    const key = `${context.filePath}:${binding}`;
    if (!name || resolving.has(key)) {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    resolving.add(key);
    try {
        const resolved = context.lexical.resolveIdentifier(node);
        if (resolved.values.length === 1 && !resolved.unresolved) {
            return context.evaluate(
                resolved.values[0],
                context.program,
                context.filePath,
                context.lexical,
                resolving
            );
        }
        const imported = context.lexical.importBinding(node);
        if (!imported) {
            return UNKNOWN_REGISTRATION_TYPES;
        }
        const importedPath = resolveModulePath(context.filePath, imported.source);
        const importedProgram = importedPath && context.loadProgram(importedPath);
        return importedPath && importedProgram
            ? evaluateExport(
                imported.imported,
                importedProgram,
                importedPath,
                context,
                resolving
            )
            : UNKNOWN_REGISTRATION_TYPES;
    }
    finally {
        resolving.delete(key);
    }
}

export function evaluateLexicalMember(
    node: MutationAstNode,
    context: RoutingLexicalEvaluationContext,
    resolving: Set<string>
): RegistrationTypeCollection {
    const property = readMutationAstName(node.property) || (readMutationAstString(node.property) ?? '');
    const object = unwrapMutationAstExpression(asMutationAstNode(node.object));
    if (object?.type !== 'Identifier') {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    const resolved = context.lexical.resolveIdentifier(object);
    if (resolved.unresolved || resolved.values.length !== 1) {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    const initializer = unwrapMutationAstExpression(resolved.values[0]);
    if (initializer?.type !== 'ObjectExpression') {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    const member = asMutationAstNodes(initializer.properties).find(
        (candidate) => (readMutationAstName(candidate.key) || (readMutationAstString(candidate.key) ?? '')) === property
    );
    return member
        ? context.evaluate(
            asMutationAstNode(member.value),
            context.program,
            context.filePath,
            context.lexical,
            resolving
        )
        : UNKNOWN_REGISTRATION_TYPES;
}

export function readAppInboxType(value: MutationAstNode | undefined): string {
    const node = unwrapMutationAstExpression(value);
    if (
        node?.type !== 'MemberExpression' &&
        node?.type !== 'OptionalMemberExpression'
    ) {
        return '';
    }
    return readMutationAstName(node.object) === 'AppInboxType' ? readMutationAstName(node.property) : '';
}

export function isStaticObjectEntries(
    value: MutationAstNode | undefined,
    lexical: MutationBoundaryLexicalValues
): boolean {
    const node = unwrapMutationAstExpression(value);
    if (
        node?.type !== 'CallExpression' &&
        node?.type !== 'OptionalCallExpression'
    ) {
        return false;
    }
    const callee = asMutationAstNode(node.callee);
    return (
        readMutationAstMemberName(callee) === 'entries' &&
        isProvenGlobalBuiltin(asMutationAstNode(callee?.object), 'Object', lexical)
    );
}

export function isProvenGlobalBuiltin(
    value: MutationAstNode | undefined,
    name: 'Map' | 'Object' | 'Set',
    lexical: MutationBoundaryLexicalValues,
    resolving = new Set<string>()
): boolean {
    const node = unwrapMutationAstExpression(value);
    if (!node) {
        return false;
    }
    if (node.type === 'Identifier') {
        const key = lexical.bindings.identifierKey(node);
        if (key === `unbound:${name}`) {
            return true;
        }
        if (!key || resolving.has(key)) {
            return false;
        }
        const resolved = lexical.resolveIdentifier(node);
        return (
            !resolved.unresolved &&
            resolved.values.length > 0 &&
            resolved.values.every((candidate) =>
                isProvenGlobalBuiltin(
                    candidate,
                    name,
                    lexical,
                    new Set(resolving).add(key)
                )
            )
        );
    }
    if (
        node.type === 'MemberExpression' ||
        node.type === 'OptionalMemberExpression'
    ) {
        const object = asMutationAstNode(node.object);
        return (
            readMutationAstName(node.property) === name &&
            object?.type === 'Identifier' &&
            readMutationAstName(object) === 'globalThis' &&
            lexical.bindings.identifierKey(object) === 'unbound:globalThis'
        );
    }
    if (
        node.type === 'ConditionalExpression' ||
        node.type === 'LogicalExpression'
    ) {
        const alternatives = node.type === 'ConditionalExpression'
            ? [asMutationAstNode(node.consequent), asMutationAstNode(node.alternate)]
            : [asMutationAstNode(node.left), asMutationAstNode(node.right)];
        return alternatives.every((candidate) => isProvenGlobalBuiltin(candidate, name, lexical, new Set(resolving)));
    }
    return false;
}

function evaluateExport(
    name: string,
    program: MutationAstNode,
    filePath: string,
    parent: RoutingLexicalEvaluationContext,
    resolving: Set<string>
): RegistrationTypeCollection {
    const lexical = createMutationBoundaryLexicalValues(program);
    const context = { ...parent, program, filePath, lexical };
    const identifier = findExportIdentifier(program, name);
    const local = identifier
        ? evaluateLexicalIdentifier(identifier, context, resolving)
        : UNKNOWN_REGISTRATION_TYPES;
    if (local.kind === 'known') {
        return local;
    }
    for (const statement of asMutationAstNodes(program.body)) {
        if (statement.type === 'ExportNamedDeclaration') {
            const specifier = asMutationAstNodes(statement.specifiers).find(
                (candidate) => readMutationAstName(candidate.exported) === name
            );
            const source = readMutationAstString(statement.source);
            if (specifier && source) {
                const nextPath = resolveModulePath(filePath, source);
                const nextProgram = nextPath && parent.loadProgram(nextPath);
                if (nextPath && nextProgram) {
                    return evaluateExport(
                        readMutationAstName(specifier.local) || name,
                        nextProgram,
                        nextPath,
                        parent,
                        resolving
                    );
                }
            }
        }
        if (statement.type !== 'ExportAllDeclaration') {
            continue;
        }
        const nextPath = resolveModulePath(filePath, readMutationAstString(statement.source) ?? '');
        const nextProgram = nextPath && parent.loadProgram(nextPath);
        if (!nextPath || !nextProgram) {
            continue;
        }
        const found = evaluateExport(
            name,
            nextProgram,
            nextPath,
            parent,
            resolving
        );
        if (found.kind === 'known') {
            return found;
        }
    }
    return UNKNOWN_REGISTRATION_TYPES;
}

function findExportIdentifier(
    program: MutationAstNode,
    name: string
): MutationAstNode | undefined {
    const declaration = findAstNode(
        program,
        (candidate) =>
            (candidate.type === 'VariableDeclarator' ||
                candidate.type === 'FunctionDeclaration') &&
            readMutationAstName(candidate.id) === name
    );
    return asMutationAstNode(declaration?.id);
}

function resolveModulePath(
    fromFile: string,
    specifier: string
): string | undefined {
    const absolute = specifier.startsWith('.')
        ? path.resolve(path.dirname(fromFile), specifier)
        : specifier.startsWith('@shared-server/')
        ? path.resolve(
            `packages/shared-server/${specifier.slice('@shared-server/'.length)}`
        )
        : undefined;
    if (!absolute) {
        return undefined;
    }
    const relative = normalizePath(path.relative(process.cwd(), absolute));
    return [relative, `${relative}.ts`, relative.replace(/\.js$/u, '.ts')].find(
        existsSync
    );
}

function normalizePath(value: string): string {
    return value.split(path.sep).join('/').replace(/^\.\//u, '');
}
