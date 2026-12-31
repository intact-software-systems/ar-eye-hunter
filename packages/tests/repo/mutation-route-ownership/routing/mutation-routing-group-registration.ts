import path from 'node:path';

import {
    asTypedMutationAstNode,
    asTypedMutationAstNodes,
    readMutationAstName,
    readMutationAstString,
    type MutationAstNode
} from '../mutation-ast.ts';
import { resolveModuleString } from './mutation-routing-call-graph.ts';

interface FindGroupRouteHandlerInput {
    readonly program: MutationAstNode;
    readonly method: string;
    readonly routePath: string;
    readonly familyOwnerName: string;
    readonly expectedFamilyRouteCount?: number;
}

interface GroupRegistrationRootContract {
    readonly familyOwnerName: string;
    readonly familySourcePath: string;
    readonly program: MutationAstNode;
    readonly rootOwnerName: string;
    readonly rootSourcePath: string;
}

interface DirectRouteRegistration {
    readonly handler: MutationAstNode;
    readonly method: string;
    readonly ownerName: string;
    readonly routePath: string;
}

interface DirectOwnerCall {
    readonly argumentNames: readonly string[];
    readonly ownerName: string;
}

interface RootFamilyRegistration {
    readonly name: string;
    readonly sourcePath: string;
    readonly requiresAuthorization: boolean;
    readonly inlineReadRoutes?: readonly string[];
}

const ROOT_FAMILY_CALLS: readonly RootFamilyRegistration[] = [
    { name: 'registerGroupStateReadRoutes', sourcePath: './register-group-state-read-routes.ts', requiresAuthorization: true },
    { name: 'registerGroupQuickJoinRoute', sourcePath: './register-group-quick-join-route.ts', requiresAuthorization: false },
    {
        name: 'registerGroupMoveRoutes',
        sourcePath: './register-group-move-routes.ts',
        requiresAuthorization: false,
        inlineReadRoutes: ['get /api/state/apps/:applicationId/workspaces/:workspaceId/group-moves']
    },
    {
        name: 'registerGroupSessionRoutes',
        sourcePath: './register-group-session-routes.ts',
        requiresAuthorization: false,
        inlineReadRoutes: [
            'get /api/state/apps/:applicationId/workspaces/:workspaceId/group-sessions',
            'get /api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/session'
        ]
    },
    {
        name: 'registerGuestBookingRoutes',
        sourcePath: './guests/register-guest-booking-routes.ts',
        requiresAuthorization: false,
        inlineReadRoutes: ['post /api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/session/guest/preview']
    },
    { name: 'registerGroupStateMutationRoutes', sourcePath: './register-group-state-mutation-routes.ts', requiresAuthorization: true },
    { name: 'registerGroupLifecycleRoutes', sourcePath: './register-group-lifecycle-routes.ts', requiresAuthorization: false },
    { name: 'registerTemporaryRoomRoutes', sourcePath: './guests/register-temporary-room-routes.ts', requiresAuthorization: false, inlineReadRoutes: [] },
    {
        name: 'registerRoomGuestRedemptionRoute',
        sourcePath: './guests/register-room-guest-redemption-route.ts',
        requiresAuthorization: false,
        inlineReadRoutes: ['post /api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/guests/preview']
    },
    { name: 'registerGroupAdmissionRoutes', sourcePath: './register-group-admission-routes.ts', requiresAuthorization: false },
    { name: 'registerGroupMembershipRoutes', sourcePath: './register-group-membership-routes.ts', requiresAuthorization: true },
    { name: 'registerGroupPresenceRoutes', sourcePath: './register-group-presence-routes.ts', requiresAuthorization: true },
    { name: 'registerGroupPublicationRoutes', sourcePath: './register-group-publication-routes.ts', requiresAuthorization: false },
    {
        name: 'registerGroupTopicSubscriptionRoutes',
        sourcePath: './register-group-topic-subscription-routes.ts',
        requiresAuthorization: true
    }
];

export function hasExactGroupRegistrationRoot({
    familyOwnerName,
    familySourcePath,
    program,
    rootOwnerName,
    rootSourcePath
}: GroupRegistrationRootContract): boolean {
    const familyContract = ROOT_FAMILY_CALLS.find(({ name }) => name === familyOwnerName);
    if (
        !familyContract ||
        familyContract.sourcePath !== relativeImportPath(rootSourcePath, familySourcePath)
    ) {
        return false;
    }
    const roots = findExportedFunctions(program, rootOwnerName);
    if (roots.length !== 1) {
        return false;
    }
    const root = roots[0]!;
    const parameters = toParameterNames(root);
    if (parameters.length !== 2 || parameters.some((name) => !name)) {
        return false;
    }
    const statements = getBlockStatements(asTypedMutationAstNode(root.body)).filter((statement) => !isInertStatement(statement));
    const authorization = findAuthorizationBinding(program, statements[0], parameters[1]!);
    if (!authorization) {
        return false;
    }
    const calls = statements.slice(1);
    return calls.length === ROOT_FAMILY_CALLS.length && ROOT_FAMILY_CALLS.every(({ name, sourcePath, requiresAuthorization }) => {
        const binding = findNamedImportBinding(program, name, sourcePath);
        const arguments_ = requiresAuthorization ? [...parameters, authorization] : parameters;
        return binding !== undefined && calls.filter((statement) => isExactDirectCall(statement, binding, arguments_)).length === 1;
    });
}

export function findDirectGroupRouteHandler({
    program,
    method,
    routePath,
    familyOwnerName,
    expectedFamilyRouteCount
}: FindGroupRouteHandlerInput): MutationAstNode | undefined {
    const familyOwners = findExportedFunctions(program, familyOwnerName);
    if (familyOwners.length !== 1) {
        return undefined;
    }
    const familyOwner = familyOwners[0]!;
    const familyParameters = toParameterNames(familyOwner);
    if (familyParameters.length !== expectedFamilyParameterCount(familyOwnerName) || familyParameters.some((name) => !name)) {
        return undefined;
    }
    const readRoutes = ROOT_FAMILY_CALLS.find(({ name }) => name === familyOwnerName)?.inlineReadRoutes;
    if (readRoutes !== undefined) {
        return findInlineFamilyHandler({ program, owner: familyOwner, method, routePath, expectedFamilyRouteCount, readRoutes });
    }
    const direct = findDirectRegistration(program, familyOwner);
    if (direct) {
        return (expectedFamilyRouteCount === undefined || expectedFamilyRouteCount === 1) &&
                direct.method === method && direct.routePath === routePath
            ? direct.handler
            : undefined;
    }
    const calledOwners = collectDirectFamilyOwnerCalls(familyOwner);
    if (!calledOwners || new Set(calledOwners.map((call) => call.ownerName)).size !== calledOwners.length) {
        return undefined;
    }
    if (
        expectedFamilyRouteCount &&
        calledOwners.length !== expectedFamilyRouteCount
    ) {
        return undefined;
    }
    if (!hasOnlyDirectRouteOwners(program, calledOwners, familyParameters)) {
        return undefined;
    }
    const exact = collectDirectRegistrations(program).filter(
        (registration) => registration.method === method && registration.routePath === routePath
    );
    return exact.length === 1 && calledOwners.some((call) => call.ownerName === exact[0]?.ownerName)
        ? exact[0].handler
        : undefined;
}

interface InlineFamilyHandlerInput {
    readonly program: MutationAstNode;
    readonly owner: MutationAstNode;
    readonly method: string;
    readonly routePath: string;
    readonly expectedFamilyRouteCount: number | undefined;
    readonly readRoutes: readonly string[];
}

function findInlineFamilyHandler(input: InlineFamilyHandlerInput): MutationAstNode | undefined {
    const registrations = collectInlineRegistrations(input.program, input.owner);
    if (!registrations) {
        return undefined;
    }
    const isRead = (entry: DirectRouteRegistration) => input.readRoutes.includes(entry.method + ' ' + entry.routePath);
    const reads = registrations.filter(isRead);
    const mutations = registrations.filter((entry) => !isRead(entry));
    if (
        reads.length !== input.readRoutes.length ||
        !input.readRoutes.every((routePath) => reads.filter((entry) => entry.method + ' ' + entry.routePath === routePath).length === 1) ||
        (input.expectedFamilyRouteCount !== undefined && mutations.length !== input.expectedFamilyRouteCount)
    ) {
        return undefined;
    }
    const matched = registrations.filter((entry) => entry.method === input.method && entry.routePath === input.routePath);
    return matched.length === 1 ? matched[0]?.handler : undefined;
}

function collectInlineRegistrations(program: MutationAstNode, owner: MutationAstNode): readonly DirectRouteRegistration[] | undefined {
    const registrations: DirectRouteRegistration[] = [];
    const bindings: MutationAstNode[] = [];
    for (const statement of getBlockStatements(asTypedMutationAstNode(owner.body))) {
        const scopedProgram = { ...program, body: [...bindings, ...asTypedMutationAstNodes(program.body)] };
        if (isInertStatement(statement) || isStaticStringBinding(scopedProgram, statement)) {
            bindings.unshift(statement);
            continue;
        }
        const registration = toInlineRegistration(scopedProgram, owner, statement);
        if (!registration) {
            return undefined;
        }
        registrations.push(registration);
    }
    return registrations.length > 0 ? registrations : undefined;
}

function isStaticStringBinding(program: MutationAstNode, statement: MutationAstNode): boolean {
    return statement.type === 'VariableDeclaration' && statement.kind === 'const' &&
        asTypedMutationAstNodes(statement.declarations).every((declaration) =>
            asTypedMutationAstNode(declaration.id)?.type === 'Identifier' &&
            resolveModuleString(program, asTypedMutationAstNode(declaration.init)) !== undefined
        );
}

function toInlineRegistration(
    program: MutationAstNode,
    owner: MutationAstNode,
    statement: MutationAstNode
): DirectRouteRegistration | undefined {
    if (statement.type !== 'ExpressionStatement') {
        return undefined;
    }
    const call = asTypedMutationAstNode(statement.expression);
    const callee = asTypedMutationAstNode(call?.callee);
    if (
        call?.type !== 'CallExpression' || callee?.type !== 'MemberExpression' || callee.computed ||
        readMutationAstName(asTypedMutationAstNode(callee.object)) !== toParameterNames(owner)[0] || asTypedMutationAstNodes(call.arguments).length !== 2
    ) {
        return undefined;
    }
    const handler = resolveDirectHandler(program, asTypedMutationAstNodes(call.arguments)[1], toParameterNames(owner).slice(1));
    const routePath = resolveModuleString(program, asTypedMutationAstNodes(call.arguments)[0]);
    const method = readMutationAstName(asTypedMutationAstNode(callee.property));
    const ownerName = readMutationAstName(asTypedMutationAstNode(owner.id));
    return handler && routePath && method && ownerName ? { handler, method, ownerName, routePath } : undefined;
}

function findNamedImportBinding(
    program: MutationAstNode,
    expectedName: string,
    expectedSourcePath: string
): string | undefined {
    const bindings = asTypedMutationAstNodes(program.body).flatMap((statement) => {
        if (statement.type !== 'ImportDeclaration') {
            return [];
        }
        const sourcePath = readMutationAstString(asTypedMutationAstNode(statement.source));
        return asTypedMutationAstNodes(statement.specifiers)
            .filter((specifier) => readMutationAstName(asTypedMutationAstNode(specifier.imported)) === expectedName && sourcePath === expectedSourcePath)
            .map((specifier) => ({ sourcePath, specifier }));
    });
    if (bindings.length !== 1) {
        return undefined;
    }
    const binding = bindings[0]!;
    return binding.specifier.type === 'ImportSpecifier' ? readMutationAstName(asTypedMutationAstNode(binding.specifier.local)) : undefined;
}

function relativeImportPath(rootSourcePath: string, familySourcePath: string): string {
    const relative = path.posix.relative(path.posix.dirname(rootSourcePath), familySourcePath);
    return relative.startsWith('.') ? relative : `./${relative}`;
}

function collectDirectFamilyOwnerCalls(owner: MutationAstNode): readonly DirectOwnerCall[] | undefined {
    const calledOwners: DirectOwnerCall[] = [];
    for (const statement of getBlockStatements(asTypedMutationAstNode(owner.body))) {
        if (isInertStatement(statement)) {
            continue;
        }
        if (statement.type !== 'ExpressionStatement') {
            return undefined;
        }
        const call = asTypedMutationAstNode(statement.expression);
        if (call?.type !== 'CallExpression') {
            return undefined;
        }
        const callee = asTypedMutationAstNode(call.callee);
        if (callee?.type !== 'Identifier') {
            return undefined;
        }
        const argumentNames = asTypedMutationAstNodes(call.arguments).map(readMutationAstName);
        if (argumentNames.some((name) => !name)) {
            return undefined;
        }
        calledOwners.push({ argumentNames, ownerName: readMutationAstName(callee) });
    }
    return calledOwners.length > 0 ? calledOwners : undefined;
}

function hasOnlyDirectRouteOwners(
    program: MutationAstNode,
    calls: readonly DirectOwnerCall[],
    familyParameters: readonly string[]
): boolean {
    return calls.every((call) => {
        const owners = findTopLevelFunctions(program, call.ownerName);
        if (owners.length !== 1) {
            return false;
        }
        const parameters = toParameterNames(owners[0]!);
        return (
            parameters.length === call.argumentNames.length &&
            sameNames(call.argumentNames, familyParameters.slice(0, parameters.length)) &&
            findDirectRegistration(program, owners[0]!) !== undefined
        );
    });
}

function findAuthorizationBinding(program: MutationAstNode, statement: MutationAstNode | undefined, dependencyName: string): string | undefined {
    if (statement?.type !== 'VariableDeclaration' || statement.kind !== 'const') {
        return undefined;
    }
    const declarations = asTypedMutationAstNodes(statement.declarations);
    if (declarations.length !== 1) {
        return undefined;
    }
    const factory = findNamedImportBinding(program, 'createGroupStateRouteAuthorization', './group-state-route-authorization.ts');
    const call = asTypedMutationAstNode(declarations[0]?.init);
    return factory && isExactCall(call, factory, [dependencyName]) ? readMutationAstName(asTypedMutationAstNode(declarations[0]?.id)) : undefined;
}

function isInertStatement(statement: MutationAstNode): boolean {
    if (statement.type === 'EmptyStatement') {
        return true;
    }
    if (statement.type !== 'VariableDeclaration' || statement.kind !== 'const') {
        return false;
    }
    return asTypedMutationAstNodes(statement.declarations).every((declaration) => {
        const value = asTypedMutationAstNode(declaration.init);
        return asTypedMutationAstNode(declaration.id)?.type === 'Identifier' && value !== undefined &&
            ['StringLiteral', 'NumericLiteral', 'BooleanLiteral', 'NullLiteral'].includes(value.type);
    });
}

function isExactDirectCall(
    statement: MutationAstNode | undefined,
    callName: string,
    argumentNames: readonly string[]
): boolean {
    return (
        statement?.type === 'ExpressionStatement' &&
        isExactCall(asTypedMutationAstNode(statement.expression), callName, argumentNames)
    );
}

function isExactCall(
    call: MutationAstNode | undefined,
    callName: string,
    argumentNames: readonly string[]
): boolean {
    return (
        call?.type === 'CallExpression' &&
        asTypedMutationAstNode(call.callee)?.type === 'Identifier' &&
        readMutationAstName(asTypedMutationAstNode(call.callee)) === callName &&
        sameNames(asTypedMutationAstNodes(call.arguments).map(readMutationAstName), argumentNames)
    );
}

function expectedFamilyParameterCount(familyOwnerName: string): number | undefined {
    const family = ROOT_FAMILY_CALLS.find(({ name }) => name === familyOwnerName);
    return family ? (family.requiresAuthorization ? 3 : 2) : undefined;
}

function toParameterNames(owner: MutationAstNode): readonly string[] {
    return asTypedMutationAstNodes(owner.params).map((parameter) => {
        const binding = parameter.type === 'AssignmentPattern' ? asTypedMutationAstNode(parameter.left) : parameter;
        return readMutationAstName(binding);
    });
}

function sameNames(actual: readonly string[], expected: readonly string[]): boolean {
    return (
        actual.length === expected.length && actual.every((name, index) => name === expected[index])
    );
}

function collectDirectRegistrations(program: MutationAstNode): readonly DirectRouteRegistration[] {
    return asTypedMutationAstNodes(program.body)
        .map(toTopLevelDeclaration)
        .filter((node): node is MutationAstNode => node?.type === 'FunctionDeclaration')
        .map((owner) => findDirectRegistration(program, owner))
        .filter((registration): registration is DirectRouteRegistration => registration !== undefined);
}

function findDirectRegistration(
    program: MutationAstNode,
    owner: MutationAstNode
): DirectRouteRegistration | undefined {
    const statements = getBlockStatements(asTypedMutationAstNode(owner.body)).filter((statement) => !isInertStatement(statement));
    if (statements.length !== 1 || statements[0]?.type !== 'ExpressionStatement') {
        return undefined;
    }
    return toInlineRegistration(program, owner, statements[0]);
}

function resolveDirectHandler(
    program: MutationAstNode,
    handler: MutationAstNode | undefined,
    capturedParameters: readonly string[]
): MutationAstNode | undefined {
    if (!handler) {
        return undefined;
    }
    if (handler.type === 'Identifier') {
        const targets = findTopLevelFunctions(program, readMutationAstName(handler));
        return targets.length === 1 ? targets[0] : undefined;
    }
    if (handler.type !== 'ArrowFunctionExpression' && handler.type !== 'FunctionExpression') {
        return handler;
    }
    const call = findDirectWrapperCall(handler);
    if (!call) {
        return handler;
    }
    const callee = asTypedMutationAstNode(call.callee);
    if (callee?.type !== 'Identifier') {
        return undefined;
    }
    const targets = findTopLevelFunctions(program, readMutationAstName(callee));
    if (targets.length !== 1) {
        return undefined;
    }
    const target = targets[0]!;
    return sameNames(asTypedMutationAstNodes(call.arguments).map(readMutationAstName), [...toParameterNames(handler), ...capturedParameters]) &&
            asTypedMutationAstNodes(call.arguments).length === toParameterNames(target).length
        ? target
        : undefined;
}

function findDirectWrapperCall(handler: MutationAstNode): MutationAstNode | undefined {
    const body = asTypedMutationAstNode(handler.body);
    if (body?.type === 'CallExpression') {
        return body;
    }
    const statements = getBlockStatements(body);
    if (statements.length !== 1 || statements[0]?.type !== 'ReturnStatement') {
        return undefined;
    }
    const returned = asTypedMutationAstNode(statements[0].argument);
    return returned?.type === 'CallExpression' ? returned : undefined;
}

function findExportedFunctions(program: MutationAstNode, name: string): readonly MutationAstNode[] {
    return asTypedMutationAstNodes(program.body)
        .filter((statement) => statement.type === 'ExportNamedDeclaration')
        .map((statement) => asTypedMutationAstNode(statement.declaration))
        .filter(
            (node): node is MutationAstNode => node?.type === 'FunctionDeclaration' && readMutationAstName(asTypedMutationAstNode(node.id)) === name
        );
}

function findTopLevelFunctions(program: MutationAstNode, name: string): readonly MutationAstNode[] {
    return asTypedMutationAstNodes(program.body)
        .map(toTopLevelDeclaration)
        .filter(
            (node): node is MutationAstNode => node?.type === 'FunctionDeclaration' && readMutationAstName(asTypedMutationAstNode(node.id)) === name
        );
}

function toTopLevelDeclaration(statement: MutationAstNode): MutationAstNode | undefined {
    return statement.type === 'ExportNamedDeclaration' ? asTypedMutationAstNode(statement.declaration) : statement;
}

function getBlockStatements(block: MutationAstNode | undefined): readonly MutationAstNode[] {
    return block?.type === 'BlockStatement' ? asTypedMutationAstNodes(block.body) : [];
}
