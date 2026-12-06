import { parse } from '@babel/parser';
import { readFileSync } from 'node:fs';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    asMutationAstNode,
    asMutationAstNodes,
    decodeMutationAstNode,
    readMutationAstName,
    readMutationAstString,
    type MutationAstNode,
    type MutationAstValue
} from '../mutation-ast.ts';
import { MutationRouteResultMemo, type MutationRouteResult } from './mutation-route-result-memo.ts';
import { findAstNode } from './mutation-routing-call-graph.ts';
import { hasExactGroupRegistrationRoot } from './mutation-routing-group-registration.ts';
import { findExactHttpRouteHandler } from './mutation-routing-http-registration.ts';
import { decodeMutationRouteInventory } from './mutation-routing-inventory-decoding.ts';
import { MUTATION_ROUTE_INVENTORY_ROWS } from './mutation-routing-owner-inventory.ts';
import { findMutationRouteReachabilityIssues } from './mutation-routing-reachability.ts';

export interface MutationRouteInventoryEntry {
    readonly transport: 'HTTP' | 'WS_INBOX' | 'WS_LIFECYCLE' | 'MAINTENANCE';
    readonly entrypoint: string;
    readonly type: AppInboxType;
    readonly owner: string;
    readonly sourcePath: string;
    readonly registrationMarker: string;
    readonly enqueueSourcePath: string;
    readonly enqueueMarker: string;
    readonly ownerSourcePath: string;
    readonly ownerDispatchPath: string;
    readonly typeOwnerSourcePath: string;
    readonly dispatchSourcePath: string;
    readonly operationDiscriminant?: string;
    readonly familyRegistrationMarker?: string;
    readonly constructionRootSourcePath?: string;
    readonly constructionRootMarker?: string;
}

export const MUTATION_ROUTE_INVENTORY: readonly MutationRouteInventoryEntry[] = decodeMutationRouteInventory(MUTATION_ROUTE_INVENTORY_ROWS);

export interface MutationRouteValidationOptions {
    readonly sourceOverrides?: ReadonlyMap<string, string>;
}

interface AstMarkerIssuesInput {
    readonly filePath: string;
    readonly marker: string;
    readonly label: string;
    readonly item: MutationRouteInventoryEntry;
    readonly sources: SourceReader;
}

/** A source that could not be read or parsed; each caller words it as its own issue. */
interface SourceReadFailure {
    readonly filePath: string;
}

type SourceRead = Either<SourceReadFailure, MutationAstNode>;

interface SourceReader {
    readonly readPaths: ReadonlySet<string>;
    readProgram(filePath: string): SourceRead;
}

interface CallChainPrograms {
    readonly source: MutationAstNode;
    readonly enqueueSource: MutationAstNode;
    readonly ownerSource: MutationAstNode;
    readonly typeOwnerSource: MutationAstNode;
    readonly dispatchSource: MutationAstNode;
}

const CANONICAL_INVENTORY_FIELDS = [
    'owner',
    'sourcePath',
    'registrationMarker',
    'enqueueSourcePath',
    'enqueueMarker',
    'ownerSourcePath',
    'ownerDispatchPath',
    'typeOwnerSourcePath',
    'dispatchSourcePath',
    'operationDiscriminant',
    'familyRegistrationMarker',
    'constructionRootSourcePath',
    'constructionRootMarker'
] as const;

const CANONICAL_INVENTORY_BY_KEY = new Map(MUTATION_ROUTE_INVENTORY.map((item) => [toRouteKey(item), item]));

// One memo per test file: Vitest isolates modules per file, so remembered results never cross files.
const MUTATION_ROUTE_RESULT_MEMO = new MutationRouteResultMemo();

export function validateMutationRouteInventory(
    inventory: readonly MutationRouteInventoryEntry[],
    options: MutationRouteValidationOptions = {}
): readonly string[] {
    return validateMutationRouteInventoryWithMemo(
        MUTATION_ROUTE_RESULT_MEMO,
        inventory,
        options.sourceOverrides ?? new Map<string, string>()
    );
}

export function validateMutationRouteInventoryWithMemo(
    memo: MutationRouteResultMemo,
    inventory: readonly MutationRouteInventoryEntry[],
    sourceOverrides: ReadonlyMap<string, string>
): readonly string[] {
    const programs = new Map<string, MutationAstNode>();
    const issues = [...validateInventoryKeys(inventory)];
    for (const item of inventory) {
        const canonical = CANONICAL_INVENTORY_BY_KEY.get(toRouteKey(item));
        if (!canonical) {
            issues.push(`Unknown mutation route: ${toRouteKey(item)}`);
            continue;
        }
        const remembered = memo.getIssues(item, sourceOverrides);
        if (remembered) {
            issues.push(...remembered);
            continue;
        }
        const result = readMutationRouteResult(item, canonical, createSourceReader(sourceOverrides, programs));
        memo.setResult(item, result, sourceOverrides);
        issues.push(...result.issues);
    }
    return issues;
}

function readMutationRouteResult(
    item: MutationRouteInventoryEntry,
    canonical: MutationRouteInventoryEntry,
    sources: SourceReader
): MutationRouteResult {
    const issues = [
        ...validateCanonicalFields(item, canonical),
        ...readRegistrationIssues(item, sources),
        ...readAstMarkerIssues({
            filePath: item.enqueueSourcePath,
            marker: item.enqueueMarker,
            label: 'enqueue',
            item,
            sources
        }),
        ...readAstMarkerIssues({
            filePath: item.typeOwnerSourcePath,
            marker: item.type.startsWith('app:') ? `'${item.type}'` : `AppInboxType.${item.type}`,
            label: 'type ownership',
            item,
            sources
        }),
        ...readOwnerMethodIssues(item, sources),
        ...readCallChainIssues(item, sources)
    ];
    return { issues, readPaths: sources.readPaths };
}

function readRegistrationIssues(item: MutationRouteInventoryEntry, sources: SourceReader): readonly string[] {
    if (item.transport !== 'HTTP') {
        return readAstMarkerIssues({
            filePath: item.sourcePath,
            marker: item.registrationMarker,
            label: 'registration',
            item,
            sources
        });
    }
    return sources.readProgram(item.sourcePath).fold(
        (failure) => [toSourceFailureIssue(item, 'registration', failure)],
        (program) => readHttpRegistrationIssues(item, program, sources)
    );
}

function readHttpRegistrationIssues(
    item: MutationRouteInventoryEntry,
    program: MutationAstNode,
    sources: SourceReader
): readonly string[] {
    const rootRead = item.constructionRootSourcePath ? sources.readProgram(item.constructionRootSourcePath) : undefined;
    const rootIssues = rootRead ? toSourceReadIssues(item, 'registration root', rootRead) : [];
    const [method, routePath] = item.entrypoint.split(' ');
    const handler = findExactHttpRouteHandler({
        program,
        method: method.toLowerCase(),
        routePath,
        registrationMarker: item.registrationMarker,
        familyRegistrationMarker: item.familyRegistrationMarker,
        expectedFamilyRouteCount: computeCanonicalFamilyRouteCount(item)
    });
    if (handler && hasRegistrationRoot(item, rootRead?.right)) {
        return rootIssues;
    }
    return [...rootIssues, `${toRouteKey(item)} registration is absent from ${item.sourcePath}`];
}

function readAstMarkerIssues({
    filePath,
    marker,
    label,
    item,
    sources
}: AstMarkerIssuesInput): readonly string[] {
    return sources.readProgram(filePath).fold(
        (failure) => [toSourceFailureIssue(item, label, failure)],
        (program) => hasExactMarker(program, marker) ? [] : [`${toRouteKey(item)} ${label} marker is absent from ${filePath}`]
    );
}

function readOwnerMethodIssues(item: MutationRouteInventoryEntry, sources: SourceReader): readonly string[] {
    const method = item.owner.split('.').at(-1) ?? '';
    return sources.readProgram(item.ownerSourcePath).fold(
        (failure) => [toSourceFailureIssue(item, 'owner', failure)],
        (program) =>
            hasOwnerCallable(program, method)
                ? []
                : [`${toRouteKey(item)} owner method is absent from ${item.ownerSourcePath}`]
    );
}

function readCallChainIssues(item: MutationRouteInventoryEntry, sources: SourceReader): readonly string[] {
    const source = sources.readProgram(item.sourcePath);
    const enqueueSource = sources.readProgram(item.enqueueSourcePath);
    const ownerSource = sources.readProgram(item.ownerSourcePath);
    const typeOwnerSource = sources.readProgram(item.typeOwnerSourcePath);
    const dispatchSource = sources.readProgram(item.dispatchSourcePath);
    const readIssues = [
        ...toSourceReadIssues(item, 'call chain', source),
        ...toSourceReadIssues(item, 'call chain', enqueueSource),
        ...toSourceReadIssues(item, 'owner', ownerSource),
        ...toSourceReadIssues(item, 'type owner', typeOwnerSource),
        ...toSourceReadIssues(item, 'owner dispatch', dispatchSource)
    ];
    if (
        !source.right || !enqueueSource.right || !ownerSource.right || !typeOwnerSource.right ||
        !dispatchSource.right
    ) {
        return readIssues;
    }
    return readReachabilityIssues(item, {
        source: source.right,
        enqueueSource: enqueueSource.right,
        ownerSource: ownerSource.right,
        typeOwnerSource: typeOwnerSource.right,
        dispatchSource: dispatchSource.right
    }, sources);
}

function readReachabilityIssues(
    item: MutationRouteInventoryEntry,
    programs: CallChainPrograms,
    sources: SourceReader
): readonly string[] {
    // The analyzer loads owner dependencies while it runs; their failures precede its own issues.
    const loaderIssues: string[] = [];
    const reachabilityIssues = findMutationRouteReachabilityIssues({
        item,
        ...programs,
        containsMarker: hasExactMarker,
        matchesMarker: hasDirectExactMarker,
        loadProgram: (filePath) =>
            sources.readProgram(filePath).fold(
                (failure) => {
                    loaderIssues.push(toSourceFailureIssue(item, 'owner dependency', failure));
                    return undefined;
                },
                (program) => program
            )
    });
    return [...loaderIssues, ...reachabilityIssues];
}

function validateInventoryKeys(inventory: readonly MutationRouteInventoryEntry[]): readonly string[] {
    const issues: string[] = [];
    const seen = new Set<string>();
    for (const item of inventory) {
        const itemKey = toRouteKey(item);
        if (seen.has(itemKey)) {
            issues.push(`Duplicate mutation route: ${itemKey}`);
        }
        seen.add(itemKey);
    }
    for (const expectedKey of CANONICAL_INVENTORY_BY_KEY.keys()) {
        if (!seen.has(expectedKey)) {
            issues.push(`Missing mutation route: ${expectedKey}`);
        }
    }
    return issues;
}

function validateCanonicalFields(
    item: MutationRouteInventoryEntry,
    canonical: MutationRouteInventoryEntry
): readonly string[] {
    return CANONICAL_INVENTORY_FIELDS
        .filter((field) => item[field] !== canonical[field])
        .map((field) => `${toRouteKey(item)} has incorrect ${field}`);
}

function hasRegistrationRoot(
    item: MutationRouteInventoryEntry,
    rootProgram: MutationAstNode | undefined
): boolean {
    if (!item.familyRegistrationMarker) {
        return true;
    }
    return Boolean(
        rootProgram &&
            item.constructionRootMarker &&
            item.constructionRootSourcePath &&
            hasExactGroupRegistrationRoot({
                program: rootProgram,
                rootOwnerName: item.constructionRootMarker,
                rootSourcePath: item.constructionRootSourcePath,
                familyOwnerName: item.familyRegistrationMarker,
                familySourcePath: item.sourcePath
            })
    );
}

function computeCanonicalFamilyRouteCount(
    item: MutationRouteInventoryEntry
): number | undefined {
    if (!item.familyRegistrationMarker) {
        return undefined;
    }
    return MUTATION_ROUTE_INVENTORY.filter(
        (candidate) => candidate.familyRegistrationMarker === item.familyRegistrationMarker
    ).length;
}

function toRouteKey(item: MutationRouteInventoryEntry): string {
    return `${item.transport}:${item.entrypoint}:${item.type}`;
}

function toSourceReadIssues(item: MutationRouteInventoryEntry, label: string, read: SourceRead): readonly string[] {
    return read.fold((failure) => [toSourceFailureIssue(item, label, failure)], () => []);
}

function toSourceFailureIssue(item: MutationRouteInventoryEntry, label: string, failure: SourceReadFailure): string {
    return `${toRouteKey(item)} ${label} source cannot be parsed: ${failure.filePath}`;
}

// Programs are shared by every route of one call; readPaths belongs to the one route this reader serves.
function createSourceReader(
    sourceOverrides: ReadonlyMap<string, string>,
    programs: Map<string, MutationAstNode>
): SourceReader {
    const readPaths = new Set<string>();
    return {
        readPaths,
        readProgram: (filePath) => {
            readPaths.add(filePath);
            const cached = programs.get(filePath);
            if (cached) {
                return Either.ofRight<SourceReadFailure, MutationAstNode>(cached);
            }
            try {
                const source = sourceOverrides.get(filePath) ?? readFileSync(filePath, 'utf8');
                const program = decodeMutationAstNode(
                    parse(source, {
                        sourceType: 'module',
                        sourceFilename: filePath,
                        plugins: ['typescript']
                    }).program
                );
                if (!program) {
                    return Either.ofLeft<SourceReadFailure, MutationAstNode>({ filePath });
                }
                programs.set(filePath, program);
                return Either.ofRight<SourceReadFailure, MutationAstNode>(program);
            }
            catch {
                return Either.ofLeft<SourceReadFailure, MutationAstNode>({ filePath });
            }
        }
    };
}

function hasExactMarker(program: MutationAstNode, marker: string): boolean {
    return someNode(program, (node) => hasDirectExactMarker(node, marker));
}

function hasDirectExactMarker(program: MutationAstNode, marker: string): boolean {
    const member = marker.match(/^(\w+)\.(\w+)$/);
    if (member) {
        const memberPath = toMemberPath(program);
        return memberPath === marker || memberPath.endsWith(`.${marker}`);
    }
    const quoted = marker.match(/^'([^']+)'$/);
    if (quoted) {
        return (readMutationAstString(program) ?? '') === quoted[1];
    }
    const comparison = marker.match(/^([\w.]+) === '([^']+)'$/);
    if (comparison) {
        return (
            program.type === 'BinaryExpression' &&
            program.operator === '===' &&
            toMemberPath(asMutationAstNode(program.left)) === comparison[1] &&
            (readMutationAstString(program.right) ?? '') === comparison[2]
        );
    }
    const call = marker.match(/^(?:(\w+)\.)?(\w+)\((?:[^']*'([^']+)')?/);
    if (call) {
        return hasExactCallMarker(program, call);
    }
    const property = marker.replace(/:$/, '');
    return (
        readMutationAstName(program) === property ||
        toMemberName(program) === property ||
        ((program.type === 'ObjectProperty' || program.type === 'ObjectMethod') &&
            readMutationAstName(asMutationAstNode(program.key)) === property)
    );
}

function hasExactCallMarker(program: MutationAstNode, call: RegExpMatchArray): boolean {
    if (program.type !== 'CallExpression') {
        return false;
    }
    const callee = asMutationAstNode(program.callee);
    if (toCallName(callee) !== call[2]) {
        return false;
    }
    if (call[1] && readMutationAstName(asMutationAstNode(callee?.object)) !== call[1]) {
        return false;
    }
    return (
        !call[3] ||
        asMutationAstNodes(program.arguments).some((argument) => someNode(argument, (node) => (readMutationAstString(node) ?? '') === call[3]))
    );
}

function hasOwnerCallable(program: MutationAstNode, method: string): boolean {
    return someNode(
        program,
        (node) =>
            ((node.type === 'ClassMethod' || node.type === 'ClassPrivateMethod') &&
                readMutationAstName(asMutationAstNode(node.key)) === method) ||
            (node.type === 'FunctionDeclaration' && readMutationAstName(asMutationAstNode(node.id)) === method) ||
            (node.type === 'ImportSpecifier' &&
                (readMutationAstName(asMutationAstNode(node.local)) === method ||
                    readMutationAstName(asMutationAstNode(node.imported)) === method))
    );
}

function someNode(value: MutationAstValue, predicate: (node: MutationAstNode) => boolean): boolean {
    return findAstNode(value, predicate) !== undefined;
}

function toCallName(node: MutationAstNode | undefined): string {
    return readMutationAstName(node) || toMemberName(node);
}

function toMemberName(node: MutationAstNode | undefined): string {
    return node?.type === 'MemberExpression' || node?.type === 'OptionalMemberExpression'
        ? readMutationAstName(asMutationAstNode(node.property))
        : '';
}

function toMemberPath(node: MutationAstNode | undefined): string {
    if (!node) {
        return '';
    }
    if (node.type === 'ThisExpression') {
        return 'this';
    }
    if (node.type === 'Identifier') {
        return readMutationAstName(node);
    }
    if (node.type !== 'MemberExpression' && node.type !== 'OptionalMemberExpression') {
        return '';
    }
    const object = toMemberPath(asMutationAstNode(node.object));
    const property = readMutationAstName(asMutationAstNode(node.property));
    return object && property ? `${object}.${property}` : '';
}
