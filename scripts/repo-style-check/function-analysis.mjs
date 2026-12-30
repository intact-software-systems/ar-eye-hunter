import {
    createNesting,
    findMatchingBrace,
    isTopLevel,
    lineFromOffset,
    lineOffsets,
    maskSource,
    nestingAfter,
    skipWhitespaceAndComments,
    splitTopLevelItems
} from './source-text.mjs';

function extractParameterList(raw, openParenthesisIndex) {
    let depth = 0;

    for (let index = openParenthesisIndex; index < raw.length; index += 1) {
        if (raw[index] === '(') {
            depth += 1;
            continue;
        }

        if (raw[index] === ')') {
            depth -= 1;
            if (depth === 0) {
                return {
                    params: raw.slice(openParenthesisIndex + 1, index),
                    closeIndex: index
                };
            }
        }
    }

    return {
        params: null,
        closeIndex: -1
    };
}

function extractFunctionBody(raw, closeParenthesisIndex) {
    let cursor = skipWhitespaceAndComments(raw, closeParenthesisIndex + 1);
    let returnType = '';

    if (raw[cursor] === ':') {
        const returnTypeStart = cursor + 1;
        const returnTypeEnd = findReturnTypeEnd(raw, returnTypeStart);
        returnType = raw.slice(returnTypeStart, returnTypeEnd).trim();
        cursor = skipWhitespaceAndComments(raw, returnTypeEnd);
    }

    if (raw.slice(cursor, cursor + 2) === '=>') {
        cursor = skipWhitespaceAndComments(raw, cursor + 2);
    }

    if (raw[cursor] !== '{') {
        return { returnType, bodyStart: -1, bodyEnd: -1 };
    }
    return { returnType, bodyStart: cursor, bodyEnd: findMatchingBrace(raw, cursor) };
}

/** A return type ends at the body, at the arrow, or at the `;` of a signature without a body. */
function findReturnTypeEnd(raw, returnTypeStart) {
    const masked = maskSource(raw);
    // A signature written inside a string, as in a test fixture, is blank in the mask.
    const code = masked[returnTypeStart - 1] === ':' ? masked : raw;
    let nesting = createNesting();
    for (let cursor = returnTypeStart; cursor < code.length; cursor += 1) {
        const character = code[cursor];
        if (character === '{' && isTopLevel({ ...nesting, brace: 0 })) {
            const objectTypeEnd = findObjectTypeEnd(raw, cursor);
            if (objectTypeEnd === -1) {
                return cursor;
            }
            cursor = objectTypeEnd;
            continue;
        }
        if (isTopLevel(nesting) && (character === ';' || code.startsWith('=>', cursor))) {
            return cursor;
        }
        nesting = nestingAfter(nesting, character);
    }
    return code.length;
}

/** The brace opens an object type, not the body, when the body or the rest of the type follows its end. */
function findObjectTypeEnd(raw, openBraceIndex) {
    const closeBraceIndex = findMatchingBrace(raw, openBraceIndex);
    if (closeBraceIndex === -1) {
        return -1;
    }
    const following = raw[skipWhitespaceAndComments(raw, closeBraceIndex + 1)];
    return ['{', '|', '&'].includes(following) ? closeBraceIndex : -1;
}

export function extractFunctionSignatures(raw) {
    const functions = [];
    const signatures = [
        /\b(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g,
        /\b(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/g,
        /\b(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*:\s*(?:async\s*)?\(/g
    ];
    const offsets = lineOffsets(raw);

    for (const signature of signatures) {
        let match;
        while ((match = signature.exec(raw)) !== null) {
            const openParenthesis = match.index + match[0].indexOf('(');
            const parsed = extractParameterList(raw, openParenthesis);
            if (parsed.params === null || parsed.closeIndex === -1) {
                continue;
            }

            const body = extractFunctionBody(raw, parsed.closeIndex);
            const params = splitTopLevelItems(parsed.params);
            functions.push({
                name: match[1],
                params,
                paramCount: params.length,
                line: lineFromOffset(offsets, openParenthesis),
                returnType: body.returnType,
                bodyStart: body.bodyStart,
                bodyEnd: body.bodyEnd
            });
        }
    }

    return functions;
}

export function resolveFunctionNameAtLine(raw, line) {
    const offsets = lineOffsets(raw);
    return extractFunctionSignatures(raw)
        .filter((signature) => {
            const endLine = signature.bodyEnd < 0 ? signature.line : lineFromOffset(offsets, signature.bodyEnd);
            return signature.line <= line && line <= endLine;
        })
        .toSorted((left, right) => right.line - left.line)[0]?.name;
}

export function extractCreateFactories(raw) {
    const factories = [];
    const factoryPattern = /export function\s+(create[A-Z][A-Za-z0-9_]*)\s*\(/g;
    let match;

    while ((match = factoryPattern.exec(raw)) !== null) {
        const paramsStart = match.index + match[0].length;
        let depth = 1;
        let cursor = paramsStart;

        while (cursor < raw.length && depth > 0) {
            if (raw[cursor] === '(') {
                depth += 1;
            }
            else if (raw[cursor] === ')') {
                depth -= 1;
            }
            cursor += 1;
        }

        if (depth !== 0) {
            continue;
        }

        const normalizedParams = raw
            .slice(paramsStart, cursor - 1)
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\r/g, '')
            .replace(/,\s*$/u, '')
            .replace(/\s+/gu, ' ')
            .trim();
        const paramMatch = normalizedParams.match(
            /^([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*([A-Za-z0-9_<>.[\]|&\\s]+)\s*=\s*\{\s*\}$/u
        );
        if (!paramMatch) {
            continue;
        }

        const bodyStart = raw.indexOf('{', cursor);
        const bodyEnd = bodyStart === -1 ? -1 : findMatchingBrace(raw, bodyStart);
        if (bodyStart === -1 || bodyEnd === -1) {
            continue;
        }

        factories.push({
            name: match[1],
            paramName: paramMatch[1],
            paramType: paramMatch[2].trim(),
            bodyStart,
            bodyEnd
        });
    }

    return factories;
}
