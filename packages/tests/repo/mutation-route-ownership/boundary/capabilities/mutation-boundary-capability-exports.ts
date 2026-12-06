import { parse } from '@babel/parser';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import {
    asMutationAstNode,
    asMutationAstNodes,
    decodeMutationAstNode,
    readMutationAstName,
    readMutationAstString
} from '../../mutation-ast.ts';

const capabilityExports = new Map<string, ReadonlySet<string>>();

export function readCapabilityExports(specifier: string): ReadonlySet<string> {
    const entry = specifier.startsWith('@shared-server/')
        ? `packages/shared-server/${specifier.slice('@shared-server/'.length)}`
        : specifier.endsWith('/shared-server/mod.ts')
        ? 'packages/shared-server/mod.ts'
        : '';
    return entry ? readCapabilityExportsFromFile(entry, new Set()) : new Set();
}

function readCapabilityExportsFromFile(
    filePath: string,
    visiting: Set<string>
): ReadonlySet<string> {
    const normalized = filePath.split(path.sep).join('/');
    const cached = capabilityExports.get(normalized);
    if (cached) {
        return cached;
    }
    if (visiting.has(normalized) || !existsSync(normalized)) {
        return new Set();
    }
    visiting.add(normalized);
    const program = decodeMutationAstNode(
        parse(readFileSync(normalized, 'utf8'), {
            sourceType: 'module',
            plugins: ['typescript']
        }).program
    );
    if (!program) {
        throw new TypeError(`Unparsable capability export source: ${normalized}`);
    }
    const exports = new Set<string>();
    for (const statement of asMutationAstNodes(program.body)) {
        const declaration = asMutationAstNode(statement.declaration);
        const declaredName = readMutationAstName(declaration?.id);
        if (declaredName && isMutableCapability(declaredName)) {
            exports.add(declaredName);
        }
        const source = readMutationAstString(statement.source);
        if (!source || !source.startsWith('.')) {
            continue;
        }
        const resolved = path.resolve(path.dirname(normalized), source);
        const target = path.relative(process.cwd(), resolved).split(path.sep).join('/');
        for (const capability of readCapabilityExportsFromFile(target, visiting)) {
            exports.add(capability);
        }
    }
    visiting.delete(normalized);
    capabilityExports.set(normalized, exports);
    return exports;
}

function isMutableCapability(name: string): boolean {
    return /(?:Repository|MutationService|ManagementService)$/u.test(name);
}
