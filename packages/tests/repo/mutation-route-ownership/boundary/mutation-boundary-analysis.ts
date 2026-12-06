import { parse } from '@babel/parser';

import {
    asMutationAstNode,
    asMutationAstNodes,
    decodeMutationAstNode,
    MUTATION_AST_METADATA_KEYS,
    readMutationAstString,
    type MutationAstNode,
    type MutationAstValue
} from '../mutation-ast.ts';
import { findCapabilityMutationCalls } from './capabilities/mutation-boundary-capabilities.ts';
import { findMutationBoundaryViolationsFromRootFiles } from './mutation-boundary-traversal.ts';

const FORBIDDEN_DIRECT_MUTATORS = new Set([
    'registerAuthUser',
    'putSession',
    'deleteSession',
    'putWebSocketTicket',
    'putAgentSessionTicket',
    'consumeAgentSessionTicket',
    'upsertPrincipal',
    'upsertInstance',
    'connectSession',
    'heartbeatSession',
    'disconnectSession',
    'createGroup',
    'updateGroup',
    'joinGroup',
    'putConfig',
    'deleteConfig',
    'putOverride',
    'deleteOverride',
    'reconfigureGroupTopology',
    'removeGroupTopology',
    'writeTopologyMutation',
    'writeRtcRttMutation',
    'writeSnapshot',
    'updateDocumentLifecycle',
    'append'
]);

const FORBIDDEN_MUTATING_IMPORTS = new Set([
    'GroupTopologyConfigMutationService',
    'GroupTopologyReconfigureMutation',
    'GroupTopologyConfigRepository',
    'GroupStateRepository',
    'RtcRttRepository',
    'RtcTopologySnapshotRepository'
]);

const FORBIDDEN_IMPORT_STEMS = [
    'GroupTopologyConfigMutationService',
    'GroupTopologyReconfigureMutation',
    'GroupTopologyConfigRepository',
    'GroupStateRepository',
    'RtcRttRepository',
    'RtcTopologySnapshotRepository'
] as const;

const APP_INBOX_RECEIVER_FACTORIES = new Set(['readAppAuthInbox']);
const EXACT_APP_INBOX_RECEIVERS = new Set(['appAuthInbox']);

export const ALLOWED_DIRECT_BOUNDARY_CALLS = new Set([
    'exportBackupBundle',
    'exportDebugBundle',
    'findSnapshot',
    'listAfter',
    'listDocuments',
    'readConfig',
    'readOverride',
    'readSnapshot',
    'readTopologyView',
    'requireApiAdminSession',
    'requireApiAuthSession',
    'resetMetrics',
    'verifyIntegrity'
]);

export interface MutationBoundaryViolation {
    readonly filePath: string;
    readonly directMutatorCalls: readonly string[];
    readonly mutatingImports: readonly string[];
}

export function findMutationBoundaryViolationsFromRoots(
    roots: readonly string[]
): readonly MutationBoundaryViolation[] {
    return findMutationBoundaryViolationsFromRootFiles({
        roots,
        analyze: analyzeMutationBoundarySource
    });
}

export function analyzeMutationBoundarySource(
    source: string,
    filePath: string
): MutationBoundaryViolation {
    const program = decodeMutationAstNode(
        parse(source, {
            sourceType: 'module',
            sourceFilename: filePath,
            createImportExpressions: true,
            plugins: ['typescript']
        }).program
    );
    const directMutatorCalls = new Set<string>();
    const mutatingImports = new Set<string>();
    const directAliases = new Map<string, string>();
    for (const call of findCapabilityMutationCalls(source, filePath)) {
        directMutatorCalls.add(call);
    }

    if (program === undefined) {
        throw new TypeError(`${filePath} parsed without a program`);
    }
    walk(program, (node) => {
        if (node.type === 'ImportDeclaration') {
            readImportDeclaration(node, mutatingImports, directAliases);
            return;
        }
        if (node.type === 'ImportExpression') {
            const sourceValue = readMutationAstString(node.source);
            if (sourceValue && isForbiddenImportSource(sourceValue)) {
                mutatingImports.add(sourceValue);
            }
            return;
        }
        if (node.type === 'VariableDeclarator') {
            readDirectAliases(node, directAliases);
            return;
        }
        if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') {
            return;
        }
        const callee = asMutationAstNode(node.callee);
        const callName = readCallName(callee, directAliases);
        if (callName && FORBIDDEN_DIRECT_MUTATORS.has(callName) && !isKnownAppInboxCall(callee)) {
            directMutatorCalls.add(callName);
        }
    });

    return {
        filePath,
        directMutatorCalls: [...directMutatorCalls].toSorted(),
        mutatingImports: [...mutatingImports].toSorted()
    };
}

function readImportDeclaration(
    node: MutationAstNode,
    mutatingImports: Set<string>,
    directAliases: Map<string, string>
): void {
    if (node.importKind === 'type') {
        return;
    }
    const source = readMutationAstString(node.source) ?? '';
    const forbiddenSource = isForbiddenImportSource(source);
    for (const rawSpecifier of asMutationAstNodes(node.specifiers)) {
        if (rawSpecifier.importKind === 'type') {
            continue;
        }
        const imported = readAstName(rawSpecifier.imported);
        const local = readAstName(rawSpecifier.local);
        if (FORBIDDEN_MUTATING_IMPORTS.has(imported)) {
            mutatingImports.add(imported);
        }
        if (
            forbiddenSource &&
            (rawSpecifier.type === 'ImportDefaultSpecifier' ||
                rawSpecifier.type === 'ImportNamespaceSpecifier')
        ) {
            mutatingImports.add(local || source);
        }
        if (FORBIDDEN_DIRECT_MUTATORS.has(imported) && local) {
            directAliases.set(local, imported);
        }
    }
}

function readDirectAliases(node: MutationAstNode, aliases: Map<string, string>): void {
    const id = asMutationAstNode(node.id);
    const init = asMutationAstNode(node.init);
    if (!id || !init) {
        return;
    }
    if (id.type === 'Identifier') {
        const memberName = readMemberName(init);
        if (memberName && FORBIDDEN_DIRECT_MUTATORS.has(memberName)) {
            aliases.set(readAstName(id), memberName);
        }
        return;
    }
    if (id.type !== 'ObjectPattern') {
        return;
    }
    for (const property of asMutationAstNodes(id.properties)) {
        const importedName = readAstName(property.key);
        if (!FORBIDDEN_DIRECT_MUTATORS.has(importedName)) {
            continue;
        }
        const local = asMutationAstNode(property.value);
        const localName = local?.type === 'AssignmentPattern' ? readAstName(asMutationAstNode(local.left)) : readAstName(local);
        if (localName) {
            aliases.set(localName, importedName);
        }
    }
}

function readCallName(node: MutationAstNode | undefined, aliases: Map<string, string>): string {
    if (!node) {
        return '';
    }
    if (node.type === 'Identifier') {
        const name = readAstName(node);
        return aliases.get(name) ?? name;
    }
    return readMemberName(node);
}

function readMemberName(node: MutationAstNode): string {
    if (node.type !== 'MemberExpression' && node.type !== 'OptionalMemberExpression') {
        return '';
    }
    return readAstName(node.property);
}

function isKnownAppInboxCall(callee: MutationAstNode | undefined): boolean {
    if (
        !callee ||
        (callee.type !== 'MemberExpression' && callee.type !== 'OptionalMemberExpression')
    ) {
        return false;
    }
    const receiver = asMutationAstNode(callee.object);
    const receiverPath = readMemberPath(receiver);
    if (
        [...EXACT_APP_INBOX_RECEIVERS].some(
            (name) => receiverPath === name || receiverPath.endsWith(`.${name}`)
        )
    ) {
        return true;
    }
    if (
        !receiver ||
        (receiver.type !== 'CallExpression' && receiver.type !== 'OptionalCallExpression')
    ) {
        return false;
    }
    const factory = asMutationAstNode(receiver.callee);
    return factory !== undefined && APP_INBOX_RECEIVER_FACTORIES.has(readMemberName(factory));
}

function readMemberPath(node: MutationAstNode | undefined): string {
    if (!node) {
        return '';
    }
    if (node.type === 'Identifier') {
        return readAstName(node);
    }
    if (node.type !== 'MemberExpression' && node.type !== 'OptionalMemberExpression') {
        return '';
    }
    const object = readMemberPath(asMutationAstNode(node.object));
    const property = readAstName(node.property);
    return object && property ? `${object}.${property}` : '';
}

function isForbiddenImportSource(source: string): boolean {
    const fileName = source.split('/').at(-1) ?? source;
    return FORBIDDEN_IMPORT_STEMS.some((stem) => fileName.includes(stem));
}

function walk(node: MutationAstNode, visit: (node: MutationAstNode) => void): void {
    if (typeof node.type === 'string') {
        visit(node);
    }
    for (const [key, child] of Object.entries(node)) {
        if (MUTATION_AST_METADATA_KEYS.has(key)) {
            continue;
        }
        const childNode = asMutationAstNode(child);
        for (const descendant of childNode === undefined ? asMutationAstNodes(child) : [childNode]) {
            walk(descendant, visit);
        }
    }
}

function readAstName(value: MutationAstValue): string {
    const node = asMutationAstNode(value);
    return typeof node?.name === 'string' ? node.name : readMutationAstString(node) ?? '';
}
