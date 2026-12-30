import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export const functionLengthRuleId = 'function.length';
export const functionLineLimit = 60;

let memoizedTypeScript;

/** Files at or under the limit cannot hold a longer function, so they are never parsed. */
export function scanFunctionLengthFindings({ file, raw, lines }) {
    if (lines.length <= functionLineLimit) {
        return [];
    }
    return readNamedFunctions(file, raw)
        .filter(({ lineCount }) => lineCount > functionLineLimit)
        .map(({ symbol, startLine, lineCount }) => ({
            ruleId: functionLengthRuleId,
            symbol,
            message: `Function ${symbol} has ${lineCount} lines (limit ${functionLineLimit}, starts at line ` +
                `${startLine}). Split along real ownership or record an approved exception in ` +
                'docs/repo-code-style-exceptions.md.'
        }));
}

function readNamedFunctions(file, raw) {
    const ts = readTypeScript();
    const sourceFile = ts.createSourceFile(file, raw, ts.ScriptTarget.Latest, true);
    const functions = [];
    const visit = (node) => {
        const declaration = resolveNamedDeclaration(ts, node);
        if (declaration !== undefined) {
            functions.push(measureDeclaration(ts, sourceFile, declaration));
        }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    return functions;
}

/**
 * A callback without a name has no declaration to measure. That leaves the bodies of `describe`, `it` and
 * `test` out, as the standard requires.
 */
function resolveNamedDeclaration(ts, node) {
    if (!ts.isFunctionLike(node) || node.body === undefined) {
        return undefined;
    }
    if (ts.isConstructorDeclaration(node)) {
        return { node, name: 'constructor' };
    }
    if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) {
        return { node, name: node.name?.getText() ?? 'default' };
    }
    const { parent } = node;
    if (ts.isVariableDeclaration(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertyAssignment(parent)) {
        return { node: parent, name: parent.name.getText() };
    }
    return node.name === undefined ? undefined : { node, name: node.name.getText() };
}

function measureDeclaration(ts, sourceFile, { node, name }) {
    const startLine = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    const endLine = sourceFile.getLineAndCharacterOfPosition(node.end).line + 1;
    const className = ts.isClassLike(node.parent) ? node.parent.name?.getText() : undefined;
    return {
        symbol: className === undefined ? name : `${className}.${name}`,
        startLine,
        lineCount: endLine - startLine + 1
    };
}

function readTypeScript() {
    memoizedTypeScript ??= require('ts-morph').ts;
    return memoizedTypeScript;
}
