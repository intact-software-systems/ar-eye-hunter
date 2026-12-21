import { createHash } from 'node:crypto';

import { Node, Project, SyntaxKind, type SourceFile } from 'ts-morph';

import type { StoredRowStore } from './stored-row-shape-registry.ts';

/** One file's text at one revision. */
export interface StoredRowSource {
    readonly path: string;
    readonly text: string;
}

/** A decoder of a stored row and the hash of its shape. */
export interface StoredRowShape {
    /** `path#name` */
    readonly decoder: string;
    readonly path: string;
    readonly name: string;
    readonly shape: string;
}

interface TopLevelDeclaration {
    readonly name: string;
    readonly node: Node;
}

const CLOSING_TOKENS = new Set([']', ')', '}']);
const project = new Project({ useInMemoryFileSystem: true, skipAddingFilesFromTsConfig: true });

/** Every decoder the sources declare (README, "What counts as a stored-row decoder"), with its shape. */
export function computeStoredRowShapes(
    sources: readonly StoredRowSource[],
    store: StoredRowStore,
    fieldListNames: ReadonlySet<string>
): readonly StoredRowShape[] {
    const primitives = new RegExp(store.primitives, 'u');
    return sources.flatMap((source) => {
        const declarations = toTopLevelDeclarations(toSourceFile(source));
        return declarations
            .filter((declaration) => isDecoder(declaration, primitives, fieldListNames))
            .map((declaration) => ({
                decoder: `${source.path}#${declaration.name}`,
                path: source.path,
                name: declaration.name,
                shape: computeShape(declaration, declarations)
            }));
    });
}

/** The names passed into the store's field-list primitive after its first argument, in any of the sources. */
export function computeStoredRowFieldListNames(
    sources: readonly StoredRowSource[],
    store: StoredRowStore
): ReadonlySet<string> {
    const names = new Set<string>();
    for (const source of sources) {
        for (const call of toSourceFile(source).getDescendantsOfKind(SyntaxKind.CallExpression)) {
            if (call.getExpression().getText() !== store.fieldListPrimitive) {
                continue;
            }
            for (const argument of call.getArguments().slice(1)) {
                for (const identifier of argument.getDescendantsOfKind(SyntaxKind.Identifier)) {
                    names.add(identifier.getText());
                }
                if (Node.isIdentifier(argument)) {
                    names.add(argument.getText());
                }
            }
        }
    }
    return names;
}

/** The token text of the version constant's value, or null when the text declares no such constant. */
export function computeStoredRowVersion(text: string, symbol: string): string | null {
    const declaration = toSourceFile({ path: 'version.ts', text }).getVariableDeclaration(symbol);
    const initializer = declaration?.getInitializer();
    return initializer === undefined ? null : toTokenText(initializer);
}

function toSourceFile(source: StoredRowSource): SourceFile {
    return project.createSourceFile(`/${source.path}`, source.text, { overwrite: true });
}

function toTopLevelDeclarations(file: SourceFile): readonly TopLevelDeclaration[] {
    const functions = file.getFunctions().flatMap((each) => {
        const name = each.getName();
        return name === undefined ? [] : [{ name, node: each }];
    });
    const constants = file.getVariableDeclarations().map((each) => ({ name: each.getName(), node: each }));
    const members = file.getClasses().flatMap((each) =>
        [...each.getMethods(), ...each.getProperties()].map((member) => ({
            name: `${each.getName() ?? 'default'}.${member.getName()}`,
            node: member
        }))
    );
    return [...functions, ...constants, ...members];
}

function isDecoder(
    declaration: TopLevelDeclaration,
    primitives: RegExp,
    fieldListNames: ReadonlySet<string>
): boolean {
    if (primitives.test(toBareName(declaration.name))) {
        return true;
    }
    if (Node.isVariableDeclaration(declaration.node) && fieldListNames.has(declaration.name)) {
        return true;
    }
    return declaration.node.getDescendantsOfKind(SyntaxKind.CallExpression).some((call) => {
        const callee = call.getExpression();
        const name = Node.isPropertyAccessExpression(callee) ? callee.getName() : callee.getText();
        return primitives.test(name);
    });
}

/** The declaration's token text and that of every same-file declaration it reaches by name, transitively. */
function computeShape(root: TopLevelDeclaration, declarations: readonly TopLevelDeclaration[]): string {
    const reached = new Map<string, TopLevelDeclaration>([[root.name, root]]);
    const pending = [root];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
        const names = new Set(next.node.getDescendantsOfKind(SyntaxKind.Identifier).map((each) => each.getText()));
        for (const declaration of declarations) {
            if (!reached.has(declaration.name) && names.has(toBareName(declaration.name))) {
                reached.set(declaration.name, declaration);
                pending.push(declaration);
            }
        }
    }
    const text = [...reached.values()]
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((each) => `${each.name}=${toTokenText(each.node)}`)
        .join('\n');
    return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

/** The node's tokens joined by single spaces: whitespace, comments and trailing commas do not count. */
function toTokenText(node: Node): string {
    const tokens = toTokens(node);
    return tokens.filter((token, index) => token !== ',' || !CLOSING_TOKENS.has(tokens[index + 1] ?? '')).join(' ');
}

function toTokens(node: Node): readonly string[] {
    if (node.getKindName().startsWith('JSDoc')) {
        return [];
    }
    const children = node.getChildren();
    return children.length === 0 ? [node.getText()] : children.flatMap(toTokens);
}

function toBareName(name: string): string {
    return name.slice(name.lastIndexOf('.') + 1);
}
