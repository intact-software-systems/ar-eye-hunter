import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';

import {
    asTypedMutationAstNode,
    asTypedMutationAstNodes,
    MUTATION_AST_METADATA_KEYS,
    readMutationAstName,
    readMutationAstString,
    type MutationAstNode,
    type MutationAstValue
} from '../mutation-ast.ts';
import { hasExactCrdtAdminRouteDefinition } from './mutation-routing-http-registration.ts';
import type { MutationRouteInventoryEntry } from './mutation-routing-inventory.ts';
import type { MutationRoutingProgramLoader } from './mutation-routing-live-registration.ts';

const CRDT_ADMIN_MUTATIONS_PATH = 'apps/api-v1/src/crdt/create-crdt-admin-mutations.ts';
const CRDT_ADMIN_ROUTES_PATH = 'apps/api-v1/src/crdt/register-crdt-admin-routes.ts';

const GENERAL_ADMIN_USE_CASE_BY_OPERATION: Readonly<Record<string, Readonly<{ routeOwner: string; }>>> = {
    compact: { routeOwner: 'crdtCompact' },
    lifecycle: { routeOwner: 'crdtLifecycle' },
    erase: { routeOwner: 'crdtErase' }
};

interface ExactCrdtAdminRouteOperationInput {
    readonly item: MutationRouteInventoryEntry;
    readonly source: MutationAstNode;
    readonly enqueueSource: MutationAstNode;
    readonly typeOwnerSource: MutationAstNode;
    readonly handler: MutationAstNode;
    readonly loadProgram: MutationRoutingProgramLoader;
}

interface ExactLiveOperationCallInput {
    readonly root: MutationAstNode;
    readonly callName: string;
    readonly expectedOperationValues: readonly string[];
}

interface NamedOwnerOperationCallInput {
    readonly program: MutationAstNode;
    readonly ownerName: string;
    readonly callName: string;
    readonly expectedOperationValues: readonly string[];
}

interface LiveFunctionFacts {
    readonly calls: MutationAstNode[];
    readonly declarations: MutationAstNode[];
    readonly writes: MutationAstNode[];
}

interface LexicalBinding {
    readonly declaration: MutationAstNode;
    readonly declarationStatement: MutationAstNode;
}

interface ImmutableSubmittedCommandInput {
    readonly owner: MutationAstNode;
    readonly facts: LiveFunctionFacts;
    readonly binding: LexicalBinding;
    readonly bindingName: string;
    readonly submission: MutationAstNode;
}

interface AppendPatternBindingInput {
    readonly bindings: LexicalBinding[];
    readonly pattern: MutationAstNode | undefined;
    readonly declarationStatement: MutationAstNode;
    readonly bindingName: string;
}

interface LiveReturnCompletion {
    readonly kind: 'return';
    readonly value: MutationAstNode | undefined;
}

type LiveCompletion =
    | Readonly<{ kind: 'continue'; }>
    | Readonly<{ kind: 'abrupt'; }>
    | Readonly<{ kind: 'ambiguous'; }>
    | LiveReturnCompletion;

export function isCrdtAdminOperationRoute(item: MutationRouteInventoryEntry): boolean {
    return (
        item.ownerSourcePath ===
            'packages/shared-server/rallar-system/crdt/inbox/app-crdt-inbox-service.ts' &&
        item.transport === 'HTTP' &&
        item.operationDiscriminant !== undefined
    );
}

export function isExactCrdtAdminRouteOperation(input: ExactCrdtAdminRouteOperationInput): boolean {
    const operation = input.item.operationDiscriminant;
    if (!operation) {
        return false;
    }
    const adminMutations = input.loadProgram(CRDT_ADMIN_MUTATIONS_PATH);
    if (!adminMutations) {
        return false;
    }
    return (
        hasExactRouteOperation(input, operation) &&
        hasExactAdminMutationSubmission(adminMutations, operation) &&
        hasExactCommandOperation(adminMutations, operation) &&
        hasExactAppInboxType(input.typeOwnerSource, operation, input.item.type)
    );
}

function hasExactRouteOperation(
    input: ExactCrdtAdminRouteOperationInput,
    operation: string
): boolean {
    if (input.item.sourcePath === CRDT_ADMIN_ROUTES_PATH) {
        return (
            hasExactCrdtAdminRouteDefinition(
                input.source,
                input.item.entrypoint.split(' ').slice(1).join(' '),
                operation
            ) &&
            hasExactNestedOperationCall({
                root: input.handler,
                callName: 'writeCrdtAdminRouteMutation',
                expectedOperationValues: ['member:route.operation']
            }) &&
            hasNamedOwnerOperationCall({
                program: input.source,
                ownerName: 'writeCrdtAdminRouteMutation',
                callName: 'writeCrdtAdminMutation',
                expectedOperationValues: ['member:input.operation']
            })
        );
    }
    return hasExactGeneralAdminRouteOperation(input, operation);
}

function hasExactGeneralAdminRouteOperation(
    input: ExactCrdtAdminRouteOperationInput,
    operation: string
): boolean {
    const useCase = GENERAL_ADMIN_USE_CASE_BY_OPERATION[operation];
    if (!useCase || !hasSingleLiveMemberCall(input.handler, useCase.routeOwner)) {
        return false;
    }
    return hasNamedOwnerOperationCall({
        program: input.enqueueSource,
        ownerName: 'run',
        callName: 'writeCrdtAdminMutation',
        expectedOperationValues: [`literal:${operation}`]
    });
}

function hasNamedOwnerOperationCall(input: NamedOwnerOperationCallInput): boolean {
    const owners = findFunctionLikes(input.program, input.ownerName);
    const owner = owners[0];
    return (
        owners.length === 1 &&
        owner !== undefined &&
        hasExactLiveOperationCall({
            root: owner,
            callName: input.callName,
            expectedOperationValues: input.expectedOperationValues
        })
    );
}

function hasExactAdminMutationSubmission(
    program: MutationAstNode,
    operation: string
): boolean {
    const owners = findFunctionLikes(program, 'writeCrdtAdminMutation');
    if (owners.length !== 1) {
        return false;
    }
    const owner = owners[0];
    if (!owner) {
        return false;
    }
    const facts = readLiveFunctionFacts(owner);
    const submissions = facts.calls.filter((call) => isCallNamed(call, 'writeHttpAdminCommandUntilCompletion'));
    const submission = submissions[0];
    const reservation = submission
        ? traceCrdtAdminCommandReservation(program, submission)
        : undefined;
    return (
        submissions.length === 1 &&
        reservation !== undefined &&
        hasSingleLiveCallWithArgument({
            root: reservation.materialize,
            callName: 'createCrdtAdminCommand',
            argumentPath: 'input.mutation'
        }) &&
        ['rebuild-projection', 'compact', 'lifecycle', 'erase'].includes(operation)
    );
}

interface CrdtAdminCommandReservationTrace {
    readonly materialize: MutationAstNode;
}

interface SingleLiveCallWithArgumentInput {
    readonly root: MutationAstNode;
    readonly callName: string;
    readonly argumentPath: string;
}

function traceCrdtAdminCommandReservation(
    program: MutationAstNode,
    submission: MutationAstNode
): CrdtAdminCommandReservationTrace | undefined {
    const reservationCall = unwrapExpression(asTypedMutationAstNodes(submission.arguments)[0]);
    if (!reservationCall || !isCallNamed(reservationCall, 'createCrdtAdminCommandReservation')) {
        return undefined;
    }
    const reservationInputs = asTypedMutationAstNodes(reservationCall.arguments);
    const reservationInput = reservationInputs[0];
    const builders = findFunctionLikes(program, 'createCrdtAdminCommandReservation');
    const builder = builders[0];
    if (
        reservationInputs.length !== 1 ||
        reservationInput?.type !== 'ObjectExpression' ||
        builders.length !== 1 ||
        !builder ||
        readEffectiveOperation(readObjectPropertyValue(reservationInput, 'mutation')) !==
            'member:mutation.operation'
    ) {
        return undefined;
    }
    const reservation = readFunctionReturnObject(builder);
    const materialize = readObjectFunctionProperty(reservation, 'materialize');
    if (
        !reservation ||
        readMemberPath(readObjectPropertyValue(reservation, 'operation')) !==
            'input.mutation.operation' ||
        !materialize
    ) {
        return undefined;
    }
    return {
        materialize
    };
}

function readFunctionReturnObject(
    owner: MutationAstNode
): MutationAstNode | undefined {
    const body = asTypedMutationAstNode(owner.body);
    if (body?.type !== 'BlockStatement') {
        return undefined;
    }
    const completion = readStatementListCompletion(asTypedMutationAstNodes(body.body));
    const returned = completion.kind === 'return'
        ? unwrapExpression(completion.value)
        : undefined;
    return returned?.type === 'ObjectExpression' ? returned : undefined;
}

function readObjectPropertyValue(
    object: MutationAstNode | undefined,
    propertyName: string
): MutationAstNode | undefined {
    if (object?.type !== 'ObjectExpression') {
        return undefined;
    }
    const properties = asTypedMutationAstNodes(object.properties).filter(
        (property) => !property.computed && readMutationAstName(asTypedMutationAstNode(property.key)) === propertyName
    );
    if (properties.length !== 1 || properties[0]?.type !== 'ObjectProperty') {
        return undefined;
    }
    return asTypedMutationAstNode(properties[0].value);
}

function readObjectFunctionProperty(
    object: MutationAstNode | undefined,
    propertyName: string
): MutationAstNode | undefined {
    if (object?.type !== 'ObjectExpression') {
        return undefined;
    }
    const properties = asTypedMutationAstNodes(object.properties).filter(
        (property) => !property.computed && readMutationAstName(asTypedMutationAstNode(property.key)) === propertyName
    );
    if (properties.length !== 1) {
        return undefined;
    }
    const property = properties[0];
    if (property?.type === 'ObjectMethod') {
        return property;
    }
    const value = property?.type === 'ObjectProperty' ? asTypedMutationAstNode(property.value) : undefined;
    return value && isFunctionNode(value) ? value : undefined;
}

function readLexicalBinding(
    owner: MutationAstNode,
    reference: MutationAstNode,
    bindingName: string
): LexicalBinding | undefined {
    if (!bindingName) {
        return undefined;
    }
    for (const scope of readContainingLexicalScopes(owner, reference)) {
        const bindings = readScopeBindings(scope, bindingName);
        if (bindings.length > 0) {
            return bindings.length === 1 ? bindings[0] : undefined;
        }
    }
    return undefined;
}

function readContainingLexicalScopes(
    owner: MutationAstNode,
    reference: MutationAstNode
): readonly MutationAstNode[] {
    const referenceStart = readStart(reference);
    const referenceEnd = readEnd(reference);
    if (referenceStart === undefined || referenceEnd === undefined) {
        return [];
    }
    return findAll(
        owner,
        (node) => isLexicalScopeNode(node) && containsSourceRange(node, referenceStart, referenceEnd)
    ).toSorted((left, right) => sourceRangeSize(left) - sourceRangeSize(right));
}

function readScopeBindings(
    scope: MutationAstNode,
    bindingName: string
): readonly LexicalBinding[] {
    const bindings: LexicalBinding[] = [];
    if (isFunctionNode(scope)) {
        appendFunctionBindings(bindings, scope, bindingName);
    }
    if (scope.type === 'CatchClause') {
        appendPatternBinding({
            bindings,
            pattern: asTypedMutationAstNode(scope.param),
            declarationStatement: scope,
            bindingName
        });
    }
    if (scope.type === 'ClassDeclaration' || scope.type === 'ClassExpression') {
        appendPatternBinding({
            bindings,
            pattern: asTypedMutationAstNode(scope.id),
            declarationStatement: scope,
            bindingName
        });
    }
    appendDirectStatementBindings(bindings, scope, bindingName);
    return bindings;
}

function appendFunctionBindings(
    bindings: LexicalBinding[],
    scope: MutationAstNode,
    bindingName: string
): void {
    if (scope.type === 'FunctionDeclaration' || scope.type === 'FunctionExpression') {
        appendPatternBinding({
            bindings,
            pattern: asTypedMutationAstNode(scope.id),
            declarationStatement: scope,
            bindingName
        });
    }
    for (const parameter of asTypedMutationAstNodes(scope.params)) {
        appendPatternBinding({
            bindings,
            pattern: parameter,
            declarationStatement: scope,
            bindingName
        });
    }
}

function appendDirectStatementBindings(
    bindings: LexicalBinding[],
    scope: MutationAstNode,
    bindingName: string
): void {
    for (const statement of asTypedMutationAstNodes(scope.body)) {
        appendStatementBinding(bindings, statement, bindingName);
    }
    const loopDeclaration = asTypedMutationAstNode(scope.init) ?? asTypedMutationAstNode(scope.left);
    if (loopDeclaration?.type === 'VariableDeclaration') {
        appendVariableDeclarationBindings(bindings, loopDeclaration, bindingName);
    }
    if (scope.type === 'SwitchStatement') {
        for (const caseNode of asTypedMutationAstNodes(scope.cases)) {
            for (const statement of asTypedMutationAstNodes(caseNode.consequent)) {
                appendStatementBinding(bindings, statement, bindingName);
            }
        }
    }
}

function appendStatementBinding(
    bindings: LexicalBinding[],
    statement: MutationAstNode,
    bindingName: string
): void {
    if (statement.type === 'VariableDeclaration') {
        appendVariableDeclarationBindings(bindings, statement, bindingName);
    }
    else if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') {
        appendPatternBinding({
            bindings,
            pattern: asTypedMutationAstNode(statement.id),
            declarationStatement: statement,
            bindingName
        });
    }
}

function appendVariableDeclarationBindings(
    bindings: LexicalBinding[],
    declarationStatement: MutationAstNode,
    bindingName: string
): void {
    for (const declaration of asTypedMutationAstNodes(declarationStatement.declarations)) {
        if (patternBindsName(asTypedMutationAstNode(declaration.id), bindingName)) {
            bindings.push({ declaration, declarationStatement });
        }
    }
}

function appendPatternBinding(input: AppendPatternBindingInput): void {
    if (input.pattern && patternBindsName(input.pattern, input.bindingName)) {
        input.bindings.push({
            declaration: input.pattern,
            declarationStatement: input.declarationStatement
        });
    }
}

function patternBindsName(
    pattern: MutationAstNode | undefined,
    bindingName: string
): boolean {
    if (!pattern) {
        return false;
    }
    if (pattern.type === 'Identifier') {
        return readMutationAstName(pattern) === bindingName;
    }
    if (pattern.type === 'AssignmentPattern') {
        return patternBindsName(asTypedMutationAstNode(pattern.left), bindingName);
    }
    if (pattern.type === 'RestElement' || pattern.type === 'TSParameterProperty') {
        return patternBindsName(asTypedMutationAstNode(pattern.argument ?? pattern.parameter), bindingName);
    }
    if (pattern.type === 'ObjectProperty') {
        return patternBindsName(asTypedMutationAstNode(pattern.value), bindingName);
    }
    if (pattern.type === 'ObjectPattern') {
        return asTypedMutationAstNodes(pattern.properties).some((property) => patternBindsName(property, bindingName));
    }
    if (pattern.type === 'ArrayPattern') {
        return asTypedMutationAstNodes(pattern.elements).some((element) => patternBindsName(element, bindingName));
    }
    return false;
}

function isLexicalScopeNode(node: MutationAstNode): boolean {
    return (
        node.type === 'BlockStatement' ||
        node.type === 'CatchClause' ||
        node.type === 'ClassDeclaration' ||
        node.type === 'ClassExpression' ||
        node.type === 'ForStatement' ||
        node.type === 'ForInStatement' ||
        node.type === 'ForOfStatement' ||
        node.type === 'SwitchStatement' ||
        isFunctionNode(node)
    );
}

function isImmutableSubmittedCommand(input: ImmutableSubmittedCommandInput): boolean {
    const declarationStart = readStart(input.binding.declarationStatement);
    const submissionStart = readStart(input.submission);
    if (
        input.binding.declarationStatement.kind !== 'const' ||
        declarationStart === undefined ||
        submissionStart === undefined ||
        declarationStart >= submissionStart
    ) {
        return false;
    }
    return !input.facts.writes.some((write) => {
        if (readWrittenBinding(write) !== input.bindingName) {
            return false;
        }
        const writeStart = readStart(write);
        if (writeStart !== undefined && writeStart >= submissionStart) {
            return false;
        }
        const writtenBinding = readLexicalBinding(input.owner, write, input.bindingName);
        return !writtenBinding || writtenBinding.declaration === input.binding.declaration;
    });
}

function readWrittenBinding(write: MutationAstNode): string {
    return write.type === 'AssignmentExpression'
        ? readMutationAstName(asTypedMutationAstNode(write.left))
        : readMutationAstName(asTypedMutationAstNode(write.argument));
}

function hasExactCommandOperation(program: MutationAstNode, operation: string): boolean {
    const owners = findFunctionLikes(program, 'createCrdtAdminCommand');
    if (owners.length !== 1) {
        return false;
    }
    const owner = owners[0];
    if (!owner) {
        return false;
    }
    const returned = readLiveSwitchReturn(owner, 'input.operation', operation);
    const creation = unwrapExpression(returned);
    if (!creation || !isCallNamed(creation, 'createCrdtMutationCommand')) {
        return false;
    }
    const operationValue = readEffectiveOperation(asTypedMutationAstNodes(creation.arguments)[0]);
    return [`literal:${operation}`, 'member:input.operation'].includes(operationValue ?? '');
}

function hasExactAppInboxType(
    program: MutationAstNode,
    operation: string,
    type: AppInboxType
): boolean {
    const owners = findFunctionLikes(program, 'toCrdtAppInboxType');
    if (owners.length !== 1) {
        return false;
    }
    const owner = owners[0];
    if (!owner) {
        return false;
    }
    const returned = readLiveSwitchReturn(owner, 'command.operation', operation);
    return readMemberPath(unwrapExpression(returned)) === `AppInboxType.${type}`;
}

function readLiveSwitchReturn(
    owner: MutationAstNode,
    discriminant: string,
    operation: string
): MutationAstNode | undefined {
    const switches = findAll(
        owner,
        (node) => node.type === 'SwitchStatement' && readMemberPath(asTypedMutationAstNode(node.discriminant)) === discriminant
    );
    if (switches.length !== 1) {
        return undefined;
    }
    const switchStatement = switches[0];
    if (!switchStatement) {
        return undefined;
    }
    const cases = asTypedMutationAstNodes(switchStatement.cases);
    const start = cases.findIndex((caseNode) => readMutationAstString(asTypedMutationAstNode(caseNode.test)) === operation);
    return start < 0 ? undefined : readFallthroughReturn(cases.slice(start));
}

function readFallthroughReturn(
    cases: readonly MutationAstNode[]
): MutationAstNode | undefined {
    for (const caseNode of cases) {
        const completion = readStatementListCompletion(asTypedMutationAstNodes(caseNode.consequent));
        if (completion.kind === 'return') {
            return completion.value;
        }
        if (completion.kind !== 'continue') {
            return undefined;
        }
    }
    return undefined;
}

function readStatementListCompletion(
    statements: readonly MutationAstNode[]
): LiveCompletion {
    for (const statement of statements) {
        const completion = readStatementCompletion(statement);
        if (completion.kind !== 'continue') {
            return completion;
        }
    }
    return { kind: 'continue' };
}

function readStatementCompletion(statement: MutationAstNode): LiveCompletion {
    if (statement.type === 'ReturnStatement') {
        return { kind: 'return', value: asTypedMutationAstNode(statement.argument) };
    }
    if (statement.type === 'ThrowStatement' || statement.type === 'BreakStatement') {
        return { kind: 'abrupt' };
    }
    if (statement.type === 'BlockStatement') {
        return readStatementListCompletion(asTypedMutationAstNodes(statement.body));
    }
    if (statement.type === 'IfStatement') {
        return readIfStatementCompletion(statement);
    }
    if (statement.type === 'TryStatement' || statement.type === 'SwitchStatement') {
        return { kind: 'ambiguous' };
    }
    return { kind: 'continue' };
}

function readIfStatementCompletion(statement: MutationAstNode): LiveCompletion {
    const condition = readBoolean(asTypedMutationAstNode(statement.test));
    const consequent = asTypedMutationAstNode(statement.consequent);
    if (!consequent) {
        return { kind: 'ambiguous' };
    }
    if (condition === true) {
        return readStatementCompletion(consequent);
    }
    if (condition === false) {
        const alternate = asTypedMutationAstNode(statement.alternate);
        return alternate ? readStatementCompletion(alternate) : { kind: 'continue' };
    }
    return { kind: 'ambiguous' };
}

function hasExactLiveOperationCall(input: ExactLiveOperationCallInput): boolean {
    const calls = readLiveFunctionFacts(input.root).calls.filter((call) => isCallNamed(call, input.callName));
    if (calls.length !== 1) {
        return false;
    }
    const call = calls[0];
    if (!call) {
        return false;
    }
    const operation = readEffectiveOperation(asTypedMutationAstNodes(call.arguments)[0]);
    return input.expectedOperationValues.includes(operation ?? '');
}

function hasExactNestedOperationCall(input: ExactLiveOperationCallInput): boolean {
    const calls = findAll(
        input.root,
        (node) =>
            (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') &&
            isCallNamed(node, input.callName)
    );
    if (calls.length !== 1) {
        return false;
    }
    return input.expectedOperationValues.includes(
        readEffectiveOperation(asTypedMutationAstNodes(calls[0]?.arguments)[0]) ?? ''
    );
}

function hasSingleLiveCall(root: MutationAstNode, callName: string): boolean {
    return (
        readLiveFunctionFacts(root).calls.filter((call) => isCallNamed(call, callName)).length === 1
    );
}

function hasSingleLiveCallWithArgument(
    input: SingleLiveCallWithArgumentInput
): boolean {
    const calls = readLiveFunctionFacts(input.root).calls.filter(
        (call) => isCallNamed(call, input.callName)
    );
    return (
        calls.length === 1 &&
        readMemberPath(asTypedMutationAstNodes(calls[0]?.arguments)[0]) === input.argumentPath
    );
}

function hasSingleLiveMemberCall(
    root: MutationAstNode,
    ownerName: string
): boolean {
    return readLiveFunctionFacts(root).calls.filter((call) => {
        const path = readMemberPath(asTypedMutationAstNode(call.callee));
        return path.endsWith(`.${ownerName}.run`);
    }).length === 1;
}

function readEffectiveOperation(object: MutationAstNode | undefined): string | undefined {
    if (object?.type !== 'ObjectExpression') {
        return undefined;
    }
    let operation: string | undefined;
    for (const property of asTypedMutationAstNodes(object.properties)) {
        if (property.type === 'SpreadElement') {
            const spread = readMemberPath(asTypedMutationAstNode(property.argument));
            operation = spread === 'mutation' || spread === 'input' ? `member:${spread}.operation` : undefined;
            continue;
        }
        if (property.computed) {
            return undefined;
        }
        if (property.type === 'ObjectProperty' && readMutationAstName(asTypedMutationAstNode(property.key)) === 'operation') {
            operation = readOperationValue(asTypedMutationAstNode(property.value));
        }
    }
    return operation;
}

function readOperationValue(value: MutationAstNode | undefined): string | undefined {
    const literal = readMutationAstString(value);
    if (literal !== undefined) {
        return `literal:${literal}`;
    }
    const member = readMemberPath(value);
    return member ? `member:${member}` : undefined;
}

function readLiveFunctionFacts(root: MutationAstNode): LiveFunctionFacts {
    const facts: LiveFunctionFacts = { calls: [], declarations: [], writes: [] };
    visitLiveFunction(root, facts);
    return facts;
}

function visitLiveFunction(root: MutationAstNode, facts: LiveFunctionFacts): void {
    const body = asTypedMutationAstNode(root.body);
    if (body?.type === 'BlockStatement') {
        visitLiveStatementList(asTypedMutationAstNodes(body.body), facts);
        return;
    }
    visitLiveExpression(body ?? root, facts);
}

function visitLiveStatementList(
    statements: readonly MutationAstNode[],
    facts: LiveFunctionFacts
): boolean {
    for (const statement of statements) {
        if (!visitLiveStatement(statement, facts)) {
            return false;
        }
    }
    return true;
}

function visitLiveStatement(statement: MutationAstNode, facts: LiveFunctionFacts): boolean {
    if (statement.type === 'VariableDeclaration') {
        facts.declarations.push(statement);
        for (const declaration of asTypedMutationAstNodes(statement.declarations)) {
            visitLiveExpression(asTypedMutationAstNode(declaration.init), facts);
        }
        return true;
    }
    if (statement.type === 'ExpressionStatement') {
        visitLiveExpression(asTypedMutationAstNode(statement.expression), facts);
        return true;
    }
    if (statement.type === 'ReturnStatement' || statement.type === 'ThrowStatement') {
        visitLiveExpression(asTypedMutationAstNode(statement.argument), facts);
        return false;
    }
    if (statement.type === 'BlockStatement') {
        return visitLiveStatementList(asTypedMutationAstNodes(statement.body), facts);
    }
    if (statement.type === 'IfStatement') {
        return visitLiveIfStatement(statement, facts);
    }
    return true;
}

function visitLiveIfStatement(
    statement: MutationAstNode,
    facts: LiveFunctionFacts
): boolean {
    visitLiveExpression(asTypedMutationAstNode(statement.test), facts);
    const condition = readBoolean(asTypedMutationAstNode(statement.test));
    const consequent = asTypedMutationAstNode(statement.consequent);
    if (!consequent) {
        return false;
    }
    if (condition === true) {
        return visitLiveStatement(consequent, facts);
    }
    if (condition === false) {
        const alternate = asTypedMutationAstNode(statement.alternate);
        return alternate ? visitLiveStatement(alternate, facts) : true;
    }
    const consequentContinues = visitLiveStatement(consequent, facts);
    const alternate = asTypedMutationAstNode(statement.alternate);
    const alternateContinues = alternate ? visitLiveStatement(alternate, facts) : true;
    return consequentContinues || alternateContinues;
}

function visitLiveExpression(
    expression: MutationAstNode | undefined,
    facts: LiveFunctionFacts
): void {
    const node = unwrapExpression(expression);
    if (!node) {
        return;
    }
    if (isFunctionNode(node)) {
        visitLiveFunction(node, facts);
        return;
    }
    if (node.type === 'AssignmentExpression' || node.type === 'UpdateExpression') {
        facts.writes.push(node);
    }
    if (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') {
        facts.calls.push(node);
        for (const argument of asTypedMutationAstNodes(node.arguments)) {
            visitLiveExpression(argument, facts);
        }
        return;
    }
    if (node.type === 'ConditionalExpression') {
        visitLiveConditionalExpression(node, facts);
        return;
    }
    visitLiveExpressionChildren(node, facts);
}

function visitLiveConditionalExpression(
    expression: MutationAstNode,
    facts: LiveFunctionFacts
): void {
    visitLiveExpression(asTypedMutationAstNode(expression.test), facts);
    const condition = readBoolean(asTypedMutationAstNode(expression.test));
    if (condition !== false) {
        visitLiveExpression(asTypedMutationAstNode(expression.consequent), facts);
    }
    if (condition !== true) {
        visitLiveExpression(asTypedMutationAstNode(expression.alternate), facts);
    }
}

function visitLiveExpressionChildren(
    expression: MutationAstNode,
    facts: LiveFunctionFacts
): void {
    for (const [key, child] of Object.entries(expression)) {
        if (key === 'type' || MUTATION_AST_METADATA_KEYS.has(key)) {
            continue;
        }
        for (const node of Array.isArray(child) ? asTypedMutationAstNodes(child) : [asTypedMutationAstNode(child)]) {
            if (node && !isFunctionNode(node)) {
                visitLiveExpression(node, facts);
            }
        }
    }
}

function findFunctionLikes(
    program: MutationAstNode,
    name: string
): readonly MutationAstNode[] {
    return findAll(program, (node) => functionLikeName(node) === name).flatMap((node) => {
        if (node.type === 'VariableDeclarator') {
            const initializer = asTypedMutationAstNode(node.init);
            return initializer ? [initializer] : [];
        }
        if (node.type === 'ObjectProperty') {
            const value = asTypedMutationAstNode(node.value);
            return value ? [value] : [];
        }
        return [node];
    });
}

function functionLikeName(node: MutationAstNode): string {
    if (node.type === 'FunctionDeclaration') {
        return readMutationAstName(asTypedMutationAstNode(node.id));
    }
    if (
        node.type === 'ClassMethod' ||
        node.type === 'ClassPrivateMethod' ||
        node.type === 'ObjectMethod'
    ) {
        return readMutationAstName(asTypedMutationAstNode(node.key));
    }
    if (node.type !== 'VariableDeclarator' && node.type !== 'ObjectProperty') {
        return '';
    }
    const value = asTypedMutationAstNode(node.type === 'VariableDeclarator' ? node.init : node.value);
    return value && (value.type === 'ArrowFunctionExpression' || value.type === 'FunctionExpression')
        ? readMutationAstName(asTypedMutationAstNode(node.type === 'VariableDeclarator' ? node.id : node.key))
        : '';
}

function findAll(
    root: MutationAstNode,
    predicate: (node: MutationAstNode) => boolean
): MutationAstNode[] {
    const found: MutationAstNode[] = [];
    visit(root, (node) => {
        if (predicate(node)) {
            found.push(node);
        }
    });
    return found;
}

function visit(node: MutationAstNode, visitor: (node: MutationAstNode) => void): void {
    visitor(node);
    for (const [key, child] of Object.entries(node)) {
        if (!MUTATION_AST_METADATA_KEYS.has(key)) {
            for (const childNode of readAstChildNodes(child)) {
                visit(childNode, visitor);
            }
        }
    }
}

function isCallNamed(node: MutationAstNode, name: string): boolean {
    if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') {
        return false;
    }
    return readCallName(asTypedMutationAstNode(node.callee)) === name;
}

function isFunctionNode(node: MutationAstNode): boolean {
    return [
        'FunctionDeclaration',
        'FunctionExpression',
        'ArrowFunctionExpression',
        'ObjectMethod',
        'ClassMethod',
        'ClassPrivateMethod'
    ].includes(node.type);
}

function unwrapExpression(
    node: MutationAstNode | undefined
): MutationAstNode | undefined {
    if (
        node?.type === 'AwaitExpression' ||
        node?.type === 'TSAsExpression' ||
        node?.type === 'TSTypeAssertion' ||
        node?.type === 'ParenthesizedExpression'
    ) {
        return unwrapExpression(asTypedMutationAstNode(node.argument ?? node.expression));
    }
    return node;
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
    const object = readMemberPath(asTypedMutationAstNode(node.object));
    const property = readMutationAstName(asTypedMutationAstNode(node.property));
    return object && property ? `${object}.${property}` : '';
}

function readCallName(node: MutationAstNode | undefined): string {
    return readMutationAstName(node) || readMemberName(node);
}

function readMemberName(node: MutationAstNode | undefined): string {
    return node?.type === 'MemberExpression' || node?.type === 'OptionalMemberExpression'
        ? readMutationAstName(asTypedMutationAstNode(node.property))
        : '';
}

function readBoolean(node: MutationAstNode | undefined): boolean | undefined {
    return node?.type === 'BooleanLiteral' && typeof node.value === 'boolean'
        ? node.value
        : undefined;
}

function readStart(node: MutationAstNode): number | undefined {
    return typeof node.start === 'number' ? node.start : undefined;
}

function readEnd(node: MutationAstNode): number | undefined {
    return typeof node.end === 'number' ? node.end : undefined;
}

function containsSourceRange(
    node: MutationAstNode,
    referenceStart: number,
    referenceEnd: number
): boolean {
    const start = readStart(node);
    const end = readEnd(node);
    return start !== undefined && end !== undefined && start <= referenceStart && end >= referenceEnd;
}

function sourceRangeSize(node: MutationAstNode): number {
    const start = readStart(node);
    const end = readEnd(node);
    return start === undefined || end === undefined ? Number.POSITIVE_INFINITY : end - start;
}

/** A node's child is a node, an array of children, or a value that holds no node. */
function readAstChildNodes(value: MutationAstValue): readonly MutationAstNode[] {
    if (Array.isArray(value)) {
        return value.flatMap(readAstChildNodes);
    }
    const node = asTypedMutationAstNode(value);
    return node === undefined ? [] : [node];
}
