import { readdirSync } from 'node:fs';
import path from 'node:path';

import { expect, it } from 'vitest';

import { analyzeSourceFile, resolveRelativeTypeScriptDependency } from '../../helpers/source-analysis.ts';

const BROWSER_ROOT = 'packages/shared-web/browser';
const STORED_SESSION_MODULE = 'packages/shared/api/auth.ts';
const STORED_SESSION_READS: ReadonlySet<string> = new Set(['readSession', 'isLoggedIn', 'readSessionAsClientInfo']);

/** The only browser modules that read the origin's stored session itself, each with why it may (D1135). */
const STORED_SESSION_READERS: Readonly<Record<string, string>> = {
    'packages/shared-web/browser/connection/initialise-browser-middleware.ts':
        'fail-closed: refuses a recovery, and ends a generation, once the stored session is not the connection\'s own',
    'packages/shared-web/browser/session/browser-tab-session.ts': 'the pin itself: compares the stored session with the one the tab runs as',
    'packages/shared-web/browser/session/session-auth-lifecycle.ts':
        'the tab\'s own login and end: what a login replaces, and whether an end names the stored session',
    'packages/shared-web/browser/websocket/create-browser-web-socket-queue-box.ts':
        'fail-closed: issues a ticket and reconnects only while the stored session is the connection\'s own'
};

// D1135: every send-time path takes its session through the tab's pin, which the composition roots inject. A module
// that reads the stored session itself would send as whatever session another tab stored.
it('reads the stored session, outside the tab\'s pin, only in the listed browser modules', () => {
    const readers = readSourceFiles(BROWSER_ROOT).filter(readsStoredSession);

    expect(readers).toEqual(Object.keys(STORED_SESSION_READERS));
});

function readsStoredSession(filePath: string): boolean {
    const analysis = analyzeSourceFile(path.resolve(filePath));
    const isStoredSessionModule = (specifier: string | undefined): boolean =>
        specifier !== undefined && toRepositoryPath(filePath, specifier) === STORED_SESSION_MODULE;
    return analysis.imports.some((entry) =>
        isStoredSessionModule(entry.specifier) &&
        (entry.namespaceImport !== undefined ||
            entry.namedImports.some((named) => !named.typeOnly && STORED_SESSION_READS.has(named.imported)))
    ) ||
        analysis.exports.some((entry) => !entry.typeOnly && isStoredSessionModule(entry.specifier)) ||
        analysis.dynamicImports.some((entry) => isStoredSessionModule(entry.specifier));
}

function toRepositoryPath(importerPath: string, specifier: string): string | undefined {
    if (specifier.startsWith('@shared/')) {
        return specifier.replace('@shared/', 'packages/shared/');
    }
    const resolved = resolveRelativeTypeScriptDependency(path.resolve(importerPath), specifier);
    return resolved === undefined ? undefined : path.relative(process.cwd(), resolved);
}

function readSourceFiles(directory: string): readonly string[] {
    return readdirSync(directory, { withFileTypes: true })
        .flatMap((entry) => {
            const entryPath = `${directory}/${entry.name}`;
            if (entry.isDirectory()) {
                return readSourceFiles(entryPath);
            }
            return /\.tsx?$/u.test(entry.name) ? [entryPath] : [];
        })
        .sort();
}
