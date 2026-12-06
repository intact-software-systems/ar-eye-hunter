import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';

import {
    asMutationAstNode,
    asMutationAstNodes,
    MUTATION_AST_METADATA_KEYS,
    readMutationAstName,
    type MutationAstNode
} from '../mutation-ast.ts';
import { findAstNode, hasReachableAstNode } from './mutation-routing-call-graph.ts';
import { isCrdtAdminOperationRoute, isExactCrdtAdminRouteOperation } from './mutation-routing-crdt-operation.ts';
import { findExactHttpRouteHandler, isExactGroupStateRouteOperation } from './mutation-routing-http-registration.ts';
import type { MutationRouteInventoryEntry } from './mutation-routing-inventory.ts';
import { readMemberName } from './mutation-routing-live-ast.ts';
import { hasLiveAppInboxRegistration, type MutationRoutingProgramLoader } from './mutation-routing-live-registration.ts';

interface MutationRouteReachabilityInput {
    readonly item: MutationRouteInventoryEntry;
    readonly source: MutationAstNode;
    readonly enqueueSource: MutationAstNode;
    readonly ownerSource: MutationAstNode;
    readonly typeOwnerSource: MutationAstNode;
    readonly dispatchSource: MutationAstNode;
    readonly containsMarker: (node: MutationAstNode, marker: string) => boolean;
    readonly matchesMarker: (node: MutationAstNode, marker: string) => boolean;
    readonly loadProgram: MutationRoutingProgramLoader;
}

export function findMutationRouteReachabilityIssues({
    item,
    source,
    enqueueSource,
    ownerSource,
    typeOwnerSource,
    dispatchSource,
    containsMarker,
    matchesMarker,
    loadProgram
}: MutationRouteReachabilityInput): readonly string[] {
    const routeKey = `${item.transport}:${item.entrypoint}:${item.type}`;
    const handlers = findRegisteredHandlers({ item, program: source, containsMarker, matchesMarker });
    if (handlers.length === 0) {
        return [`${routeKey} registered callback cannot be resolved`];
    }
    const operation = item.operationDiscriminant;
    const operationHandlers = operation
        ? handlers.filter((handler) =>
            isCrdtAdminOperationRoute(item)
                ? isExactCrdtAdminRouteOperation({
                    item,
                    source,
                    enqueueSource,
                    typeOwnerSource,
                    handler,
                    loadProgram
                })
                : isExactGroupStateRouteOperation(handler, enqueueSource, item)
        )
        : handlers;
    const handoff = operation
        ? undefined
        : operationHandlers
            .map((handler) => findReachableHandoff({ item, source, enqueueSource, handler, matchesMarker }))
            .find((candidate) => candidate !== undefined);
    const routeConnected = operation
        ? operationHandlers.length === 1
        : Boolean(handoff && hasExpectedTypeWhenExplicit(handoff, item.type, matchesMarker));
    const issues: string[] = [];
    if (operation && operationHandlers.length !== 1) {
        issues.push(`${routeKey} operation is not connected to ${item.enqueueMarker}`);
    }
    if (!routeConnected || !hasAuthCommandDiscriminator(typeOwnerSource, item, matchesMarker)) {
        issues.push(
            `${routeKey} registered handler is not connected to ` +
                `${item.enqueueMarker} with AppInboxType.${item.type}`
        );
    }
    if (
        !hasOwnerDispatch({
            program: dispatchSource,
            filePath: item.dispatchSourcePath,
            type: item.type,
            dispatchPath: item.ownerDispatchPath,
            matchesMarker,
            loadProgram
        })
    ) {
        issues.push(`${routeKey} owner dispatch is not connected to ${item.owner}`);
    }
    return issues;
}
const AUTH_COMMAND_KIND_BY_TYPE: Readonly<Partial<Record<AppInboxType, string>>> = {
    [AppInboxType.AUTH_USER_REGISTER]: 'register-user',
    [AppInboxType.AUTH_USER_VERIFIER_UPGRADE]: 'upgrade-user-verifier',
    [AppInboxType.AUTH_SESSION_ISSUE]: 'issue-session',
    [AppInboxType.AUTH_SESSION_LOGOUT]: 'logout-session',
    [AppInboxType.AUTH_WS_TICKET_ISSUE]: 'issue-ws-ticket',
    [AppInboxType.AUTH_AGENT_SESSION_TICKETS_ISSUE]: 'issue-agent-tickets',
    [AppInboxType.AUTH_AGENT_SESSION_TICKET_CONSUME]: 'consume-agent-ticket'
};

function hasAuthCommandDiscriminator(
    typeOwnerSource: MutationAstNode,
    item: MutationRouteInventoryEntry,
    matchesMarker: (node: MutationAstNode, marker: string) => boolean
): boolean {
    const expected = AUTH_COMMAND_KIND_BY_TYPE[item.type];
    if (!expected) {
        return true;
    }
    const publicHandoffs = findFunctionLikes(typeOwnerSource, item.enqueueMarker);
    return (
        publicHandoffs.length === 0 ||
        publicHandoffs.some((method) =>
            findAll(
                method,
                (node) =>
                    node.type === 'CallExpression' &&
                    readMemberName(asMutationAstNode(node.callee)) === 'reserveAuthIntent'
            ).some((call) => {
                const arguments_ = asMutationAstNodes(call.arguments);
                const identity = arguments_[0];
                const materializer = arguments_[1];
                return (
                    !!identity &&
                    hasExactObjectProperty(identity, 'type', (value) => matchesMarker(value, `AppInboxType.${item.type}`)) &&
                    !!materializer &&
                    hasReachableAstNode(typeOwnerSource, materializer, (node) =>
                        hasExactObjectProperty(
                            node,
                            'kind',
                            (value) => readStringLiteral(value) === expected
                        ))
                );
            })
        )
    );
}

interface FindRegisteredHandlersInput {
    readonly item: MutationRouteInventoryEntry;
    readonly program: MutationAstNode;
    readonly containsMarker: (node: MutationAstNode, marker: string) => boolean;
    readonly matchesMarker: (node: MutationAstNode, marker: string) => boolean;
}

function findRegisteredHandlers({
    item,
    program,
    containsMarker,
    matchesMarker
}: FindRegisteredHandlersInput): readonly MutationAstNode[] {
    if (item.transport === 'HTTP') {
        const [method, routePath] = item.entrypoint.split(' ');
        const handler = findExactHttpRouteHandler({
            program,
            method: method.toLowerCase(),
            routePath,
            registrationMarker: item.registrationMarker,
            familyRegistrationMarker: item.familyRegistrationMarker
        });
        return handler ? [handler] : [];
    }
    if (item.transport === 'MAINTENANCE') {
        return findMaintenanceHandlers({ item, program });
    }
    if (item.transport === 'WS_LIFECYCLE') {
        const registration = findCall(program, 'onWebsocketCallbacksDo', () => true);
        const callbacks = registration &&
            asMutationAstNodes(registration.arguments).find((node) => node.type === 'ObjectExpression');
        const onClose = callbacks && readObjectCallback(callbacks, 'onClose');
        return onClose ? [onClose] : [];
    }
    const topicRegistration = findCall(program, 'onInboxMessageDo', (call) => containsMarker(call, item.registrationMarker));
    if (topicRegistration) {
        const callbacks = asMutationAstNodes(topicRegistration.arguments).find(
            (node) => node.type === 'ObjectExpression'
        );
        const onMessage = callbacks && readObjectCallback(callbacks, 'onMessage');
        return onMessage ? [onMessage] : [];
    }
    const install = findCall(program, 'on', () => true);
    const handlerFactory = install && asMutationAstNodes(install.arguments)[1];
    const handlerName = handlerFactory?.type === 'CallExpression'
        ? readCallName(asMutationAstNode(handlerFactory.callee))
        : readCallName(handlerFactory);
    const handlers = handlerName ? findFunctionLikes(program, handlerName) : [];
    return handlers.filter((handler) => hasReachableAstNode(program, handler, (node) => matchesMarker(node, item.registrationMarker)));
}

function findMaintenanceHandlers({
    item,
    program
}: Pick<FindRegisteredHandlersInput, 'item' | 'program'>): readonly MutationAstNode[] {
    if (item.registrationMarker === 'installDurableDeadline') {
        const delivery = findAstNode(program, (node) => node.type === 'CallExpression' && readMutationAstName(node.callee) === item.registrationMarker);
        const options = delivery && asMutationAstNodes(delivery.arguments)[0];
        const enqueue = options && readObjectCallback(options, 'enqueue');
        return enqueue ? [enqueue] : [];
    }
    const named = findFunctionLikes(program, item.registrationMarker);
    if (named.length > 0) {
        return named;
    }
    const registration = findAstNode(
        program,
        (node) =>
            node.type === 'ObjectProperty' &&
            readMutationAstName(node.key) === item.registrationMarker
    );
    const registrationCallbacks = registration
        ? findAll(asMutationAstNode(registration.value), isFunction)
        : [];
    return registrationCallbacks;
}

interface FindReachableHandoffInput {
    readonly item: MutationRouteInventoryEntry;
    readonly source: MutationAstNode;
    readonly enqueueSource: MutationAstNode;
    readonly handler: MutationAstNode;
    readonly matchesMarker: (node: MutationAstNode, marker: string) => boolean;
}

function findReachableHandoff({
    item,
    source,
    enqueueSource,
    handler,
    matchesMarker
}: FindReachableHandoffInput): ReachableHandoff | undefined {
    if (item.sourcePath === item.enqueueSourcePath) {
        return hasReachableAstNode(source, handler, (node) => hasHandoffCall(node, item.enqueueMarker, matchesMarker))
            ? { program: source, root: handler }
            : undefined;
    }
    for (const bridgeName of findFunctionLikeNames(enqueueSource)) {
        const bridgeIsReachable = hasReachableAstNode(source, handler, (node) => {
            if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') {
                return false;
            }
            return readCallName(asMutationAstNode(node.callee)) === bridgeName;
        });
        if (!bridgeIsReachable) {
            continue;
        }
        for (const target of findFunctionLikes(enqueueSource, bridgeName)) {
            if (
                hasReachableAstNode(enqueueSource, target, (node) => hasHandoffCall(node, item.enqueueMarker, matchesMarker))
            ) {
                return { program: enqueueSource, root: target };
            }
        }
    }
    return undefined;
}

function hasExpectedTypeWhenExplicit(
    handoff: ReachableHandoff,
    expectedType: AppInboxType,
    matchesMarker: (node: MutationAstNode, marker: string) => boolean
): boolean {
    const hasAnyExplicitType = hasReachableAstNode(
        handoff.program,
        handoff.root,
        (node) => hasExactObjectProperty(node, 'type', (value) => readMemberPath(value).startsWith('AppInboxType.'))
    );
    return (
        !hasAnyExplicitType ||
        hasReachableAstNode(
            handoff.program,
            handoff.root,
            (node) => hasExactObjectProperty(node, 'type', (value) => matchesMarker(value, `AppInboxType.${expectedType}`))
        )
    );
}

function hasExactObjectProperty(
    node: MutationAstNode,
    name: string,
    matchesValue: (value: MutationAstNode) => boolean
): boolean {
    if (node.type !== 'ObjectExpression') {
        return false;
    }
    const property = asMutationAstNodes(node.properties).find(
        (candidate) => candidate.type === 'ObjectProperty' && readMutationAstName(candidate.key) === name
    );
    const value = property && asMutationAstNode(property.value);
    return value ? matchesValue(value) : false;
}

function readStringLiteral(node: MutationAstNode): string | undefined {
    return node.type === 'StringLiteral' && typeof node.value === 'string'
        ? node.value
        : undefined;
}

interface ReachableHandoff {
    readonly program: MutationAstNode;
    readonly root: MutationAstNode;
}

interface HasOwnerDispatchInput {
    readonly program: MutationAstNode;
    readonly filePath: string;
    readonly type: AppInboxType;
    readonly dispatchPath: string;
    readonly matchesMarker: (node: MutationAstNode, marker: string) => boolean;
    readonly loadProgram: MutationRoutingProgramLoader;
}

function hasOwnerDispatch({
    program,
    filePath,
    type,
    dispatchPath,
    matchesMarker,
    loadProgram
}: HasOwnerDispatchInput): boolean {
    const application = type.startsWith('app:');
    const calls = findAll(program, (node) => {
        if (node.type !== 'CallExpression') {
            return false;
        }
        const callee = asMutationAstNode(node.callee);
        return application ? readMemberPath(callee).endsWith('.appInbox.register') : readMemberName(callee) === 'registerHandler';
    });
    return calls.some((call) => {
        const registration = asMutationAstNodes(call.arguments)[0];
        if (registration?.type !== 'ObjectExpression') {
            return false;
        }
        const typeArgument = readObjectPropertyValue(registration, 'type');
        const handler = readObjectCallback(registration, 'writeQueuedCommand');
        const exactType = matchesMarker(typeArgument ?? call, application ? `'${type}'` : `AppInboxType.${type}`);
        const loopType = !application && !!typeArgument &&
            hasLiveAppInboxRegistration(program, filePath, call, typeArgument, type, loadProgram);
        if (!handler || (!exactType && !loopType)) {
            return false;
        }
        const roots = handler.type === 'Identifier' ? findFunctionLikes(program, readMutationAstName(handler)) : [handler];
        return roots.some((root) =>
            hasReachableAstNode(program, root, (node) => {
                const path = readMemberPath(asMutationAstNode(node.callee));
                return path === dispatchPath;
            })
        );
    });
}

function hasHandoffCall(
    node: MutationAstNode,
    marker: string,
    matchesMarker: (node: MutationAstNode, marker: string) => boolean
): boolean {
    if (marker.startsWith('AppInboxType.') || marker.includes('(')) {
        return matchesMarker(node, marker);
    }
    if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') {
        return false;
    }
    const callee = asMutationAstNode(node.callee);
    const path = callee ? readMemberPath(callee) : '';
    return path === marker || path.endsWith(`.${marker}`);
}

function findFunctionLikeNames(program: MutationAstNode): ReadonlySet<string> {
    const names = findAll(program, (node) => functionLikeName(node) !== '')
        .map(functionLikeName)
        .filter(Boolean);
    return new Set(names);
}

function functionLikeName(node: MutationAstNode): string {
    if (node.type === 'FunctionDeclaration') {
        return readMutationAstName(node.id);
    }
    if (
        node.type === 'ClassMethod' ||
        node.type === 'ClassPrivateMethod' ||
        node.type === 'ObjectMethod'
    ) {
        return readMutationAstName(node.key);
    }
    if (node.type !== 'VariableDeclarator' && node.type !== 'ObjectProperty') {
        return '';
    }
    const value = asMutationAstNode(node.type === 'VariableDeclarator' ? node.init : node.value);
    return value && (value.type === 'ArrowFunctionExpression' || value.type === 'FunctionExpression')
        ? readMutationAstName(node.type === 'VariableDeclarator' ? node.id : node.key)
        : '';
}

function findFunctionLikes(
    program: MutationAstNode,
    name: string
): readonly MutationAstNode[] {
    return findAll(program, (node) => {
        if (node.type === 'FunctionDeclaration') {
            return readMutationAstName(node.id) === name;
        }
        if (
            node.type === 'ClassMethod' ||
            node.type === 'ClassPrivateMethod' ||
            node.type === 'ObjectMethod'
        ) {
            return readMutationAstName(node.key) === name;
        }
        if (node.type !== 'VariableDeclarator' && node.type !== 'ObjectProperty') {
            return false;
        }
        const value = asMutationAstNode(node.type === 'VariableDeclarator' ? node.init : node.value);
        return (
            readMutationAstName(node.type === 'VariableDeclarator' ? node.id : node.key) === name &&
            !!value &&
            (value.type === 'ArrowFunctionExpression' || value.type === 'FunctionExpression')
        );
    }).map((node) => {
        if (node.type === 'VariableDeclarator') {
            return asMutationAstNode(node.init)!;
        }
        if (node.type === 'ObjectProperty') {
            return asMutationAstNode(node.value)!;
        }
        return node;
    });
}

function readObjectCallback(
    object: MutationAstNode,
    name: string
): MutationAstNode | undefined {
    const properties = asMutationAstNodes(object.properties).filter((candidate) => readMutationAstName(candidate.key) === name);
    if (properties.length !== 1) {
        return undefined;
    }
    const property = properties[0];
    if (!property) {
        return undefined;
    }
    return property.type === 'ObjectMethod' ? property : asMutationAstNode(property.value);
}

function readObjectPropertyValue(
    object: MutationAstNode,
    name: string
): MutationAstNode | undefined {
    const properties = asMutationAstNodes(object.properties).filter(
        (candidate) => candidate.type === 'ObjectProperty' && readMutationAstName(candidate.key) === name
    );
    return properties.length === 1 ? asMutationAstNode(properties[0]?.value) : undefined;
}

function findCall(
    program: MutationAstNode,
    name: string,
    predicate: (call: MutationAstNode) => boolean
): MutationAstNode | undefined {
    return findAstNode(
        program,
        (node) =>
            node.type === 'CallExpression' &&
            readMemberName(asMutationAstNode(node.callee)) === name &&
            predicate(node)
    );
}

function findAll(
    root: MutationAstNode | undefined,
    predicate: (node: MutationAstNode) => boolean
): MutationAstNode[] {
    const found: MutationAstNode[] = [];
    if (root !== undefined) {
        visit(root, (node) => {
            if (predicate(node)) {
                found.push(node);
            }
        });
    }
    return found;
}

function visit(node: MutationAstNode, visitor: (node: MutationAstNode) => void): void {
    if (typeof node.type === 'string') {
        visitor(node);
    }
    for (const [key, child] of Object.entries(node)) {
        if (MUTATION_AST_METADATA_KEYS.has(key)) {
            continue;
        }
        const childNode = asMutationAstNode(child);
        for (const descendant of childNode === undefined ? asMutationAstNodes(child) : [childNode]) {
            visit(descendant, visitor);
        }
    }
}

function readMemberPath(node: MutationAstNode | undefined): string {
    if (!node) {
        return '';
    }
    if (node.type === 'Identifier') {
        return readMutationAstName(node);
    }
    if (node.type !== 'MemberExpression' && node.type !== 'OptionalMemberExpression') {
        return '';
    }
    const object = asMutationAstNode(node.object);
    const prefix = object ? readMemberPath(object) : '';
    const property = readMutationAstName(node.property);
    return property ? (prefix ? `${prefix}.${property}` : property) : '';
}

const readCallName = (node: MutationAstNode | undefined): string => readMutationAstName(node) || readMemberName(node);

function isFunction(node: MutationAstNode): boolean {
    return [
        'FunctionDeclaration',
        'FunctionExpression',
        'ArrowFunctionExpression',
        'ObjectMethod',
        'ClassMethod',
        'ClassPrivateMethod'
    ].includes(node.type);
}
