import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { buildSync } from 'esbuild';
import {
    describe,
    expect,
    it
} from 'vitest';

import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';

import { analyzeSourceFile } from '../helpers/source-analysis.ts';

const repoRoot = process.cwd();

// Runtime-agnostic packages stay below the browser and server halves.
// Explicit runtime boundaries may add dependencies without exposing them through the pure entry.
const PACKAGE_DEPENDENCIES: Readonly<Record<string, readonly string[]>> = {
    shared: [],
    'shared-graph': ['shared'],
    'shared-web': ['shared', 'shared-graph'],
    'shared-react': ['shared', 'shared-web'],
    'shared-server': ['shared', 'shared-graph'],
    'shared-test': ['shared', 'shared-graph', 'shared-web', 'shared-server'],
    'relic-hunters': ['shared']
};

const SOURCE_BOUNDARY_DEPENDENCIES: Readonly<Record<string, readonly string[]>> = {
    'packages/relic-hunters/server/': ['shared-server']
};

const ALIAS_BY_PACKAGE: Readonly<Record<string, string>> = {
    shared: '@shared',
    'shared-graph': '@shared-graph',
    'shared-web': '@shared-web',
    'shared-react': '@shared-react',
    'shared-server': '@shared-server',
    'shared-test': '@shared-test',
    'relic-hunters': '@relic-hunters'
};

const API_PACKAGES = ['packages/shared', 'packages/shared-server', 'packages/shared-graph'];

// Temporary (RM19): files outside api-v1 and its packages that they still import. Delete a line
// together with its last import, and delete this list when it is empty. The rule below stays.
const REMAINING_OUTSIDE_IMPORTS: readonly string[] = [
    'apps/rallar-cards/public-description.ts',
    'apps/rallar-cards/server/eights-game.ts',
    'apps/rallar-cards/server/hearts-game.ts',
    'apps/rallar-cards/src/card-seats.ts',
    'apps/rallar-game-night/night-event-policy.ts',
    'apps/rallar-party/server/sketch-game.ts',
    'apps/rallar-party/server/trivia-game.ts',
    'apps/rallar-party/sketch.ts',
    'apps/rallar-party/trivia.ts',
    'apps/rallar-table/server/checkers-court.ts',
    'scripts/public-apps/public-root.ts'
];

function readSourceFiles(directory: string): string[] {
    const entries = readdirSync(path.join(repoRoot, directory), { withFileTypes: true });
    return entries.flatMap((entry) => {
        const entryPath = `${directory}/${entry.name}`;
        if (entry.isDirectory()) {
            return entry.name === 'node_modules' ? [] : readSourceFiles(entryPath);
        }
        return /\.(?:[cm]?[jt]s|[jt]sx)$/u.test(entry.name) ? [entryPath] : [];
    });
}

function readImportedAliases(filePath: string): readonly string[] {
    return readImportedSpecifiers(filePath).flatMap((specifier) => {
        const alias = /^(@[\w-]+)\//u.exec(specifier)?.[1];
        return alias ? [alias] : [];
    });
}

function readImportedSpecifiers(filePath: string): readonly string[] {
    const analysis = analyzeSourceFile(path.join(repoRoot, filePath));
    return [
        ...analysis.imports.map((entry) => entry.specifier),
        ...analysis.exports.flatMap((entry) => entry.specifier ? [entry.specifier] : []),
        ...analysis.dynamicImports.flatMap((entry) => entry.specifier ? [entry.specifier] : [])
    ];
}

/** Where each bare name of repository code leads: workspace package names first, then the tsconfig aliases. */
function readRepositoryDirectoryByName(): ReadonlyMap<string, string> {
    const workspaces = ['apps', 'packages']
        .flatMap((parent) => readdirSync(path.join(repoRoot, parent)).map((name) => `${parent}/${name}`))
        .filter((directory) => existsSync(path.join(repoRoot, directory, 'package.json')))
        .map((directory) => [String(readJsonObject(`${directory}/package.json`).name), directory] as const);
    const aliases = ['tsconfig.json', 'apps/api-v1/tsconfig.json'].flatMap((configPath) => {
        const { paths } = requireObject(readJsonObject(configPath).compilerOptions);
        return Object.entries(requireObject(paths)).map(([alias, targets]) =>
            [
                alias.replace(/\/\*$/u, ''),
                path.join(path.dirname(configPath), String(targets).replace(/\/\*$/u, ''))
            ] as const
        );
    });
    return new Map([...workspaces, ...aliases]);
}

/** The repository path an import leads to, or undefined for an npm package or a runtime built-in. */
function resolveRepositoryPath(
    importer: string,
    specifier: string,
    directoryByName: ReadonlyMap<string, string>
): string | undefined {
    if (specifier.startsWith('.')) {
        return path.join(path.dirname(importer), specifier);
    }
    const named = [...directoryByName].find(([name]) => specifier === name || specifier.startsWith(`${name}/`));
    return named && path.join(named[1], specifier.slice(named[0].length));
}

function toAllowedAliases(packageName: string, filePath: string): ReadonlySet<string> {
    const sourceDependencies = Object.entries(SOURCE_BOUNDARY_DEPENDENCIES)
        .filter(([boundary]) => filePath.startsWith(boundary))
        .flatMap(([, dependencies]) => dependencies);
    const allowed = [...PACKAGE_DEPENDENCIES[packageName], ...sourceDependencies];
    return new Set([ALIAS_BY_PACKAGE[packageName], ...allowed.map((name) => ALIAS_BY_PACKAGE[name])]);
}

// tsconfig paths must cover everything the project compiles, which includes the transitive closure
// of its dependencies -- shared-test compiles shared-server sources, so it needs shared-graph even
// though it imports none itself. The import rule above is the layering invariant; this is its floor.
function toClosure(packageName: string, seen: Set<string> = new Set()): ReadonlySet<string> {
    for (const dependency of PACKAGE_DEPENDENCIES[packageName] ?? []) {
        if (seen.has(dependency)) {
            continue;
        }
        seen.add(dependency);
        toClosure(dependency, seen);
    }
    return seen;
}

describe('package dependency direction', () => {
    it.each(['shared', 'shared-web', 'shared-test', 'shared-server', 'shared-graph'])(
        'keeps %s independent of React and shared-react',
        (packageName) => {
            const root = `packages/${packageName}`;
            const files = readSourceFiles(root);
            const jsxSources = files.filter((filePath) => /\.[jt]sx$/u.test(filePath));
            const imports = files.flatMap((filePath) =>
                readImportedSpecifiers(filePath)
                    .filter((specifier) =>
                        /^(?:npm:)?(?:react(?:[-/]|$)|@types\/react|@shared-react(?:\/|$)|@ar-eye-hunter\/shared-react)/u
                            .test(specifier) ||
                        specifier.startsWith('.') &&
                            path.resolve(repoRoot, path.dirname(filePath), specifier)
                                .startsWith(path.join(repoRoot, 'packages/shared-react') + path.sep)
                    )
                    .map((specifier) => `${filePath} imports ${specifier}`)
            );
            const manifest = existsSync(path.join(repoRoot, root, 'package.json'))
                ? readJsonObject(`${root}/package.json`)
                : {};
            const dependencies = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']
                .flatMap((field) => Object.keys(requireObject(manifest[field] ?? {})))
                .filter((name) => /^(?:react(?:-|$)|@types\/react|@ar-eye-hunter\/shared-react)/u.test(name));

            expect({ imports, dependencies, jsxSources }).toEqual({ imports: [], dependencies: [], jsxSources: [] });
        }
    );

    it.each(Object.keys(PACKAGE_DEPENDENCIES))(
        'keeps every %s import inside its declared dependencies',
        (packageName) => {
            const violations = readSourceFiles(`packages/${packageName}`).flatMap((filePath) =>
                readImportedAliases(filePath)
                    .filter((alias) => Object.values(ALIAS_BY_PACKAGE).includes(alias))
                    .filter((alias) => !toAllowedAliases(packageName, filePath).has(alias))
                    .map((alias) => `${filePath} imports ${alias}`)
            );

            expect([...new Set(violations)].toSorted()).toEqual([]);
        }
    );

    it.each(Object.keys(PACKAGE_DEPENDENCIES))(
        'declares no %s tsconfig path outside its dependency closure',
        (packageName) => {
            const config = readJsonObject(`packages/${packageName}/tsconfig.json`);
            const compilerOptions = requireObject(config.compilerOptions);
            const paths = requireObject(compilerOptions.paths);
            const permitted = new Set([
                ALIAS_BY_PACKAGE[packageName],
                ...[...toClosure(packageName)].map((name) => ALIAS_BY_PACKAGE[name])
            ]);
            const declared = Object.keys(paths).map((mapping) => mapping.replace(/\/\*$/u, ''));

            expect(declared.filter((alias) => !permitted.has(alias)).toSorted()).toEqual([]);
        }
    );

    it.each(['packages/relic-hunters/mod.ts', ...readSourceFiles('packages/relic-hunters/src')])(
        'bundles %s for browsers without server runtime code',
        (entry) => {
            const bundle = buildSync({
                absWorkingDir: repoRoot,
                entryPoints: [entry],
                bundle: true,
                platform: 'browser',
                format: 'esm',
                target: 'es2022',
                tsconfig: 'tsconfig.json',
                treeShaking: false,
                write: false,
                metafile: true
            });
            const serverInputs = Object.keys(bundle.metafile.inputs).filter((filePath) =>
                filePath.startsWith('packages/relic-hunters/server/') ||
                filePath.startsWith('packages/shared-server/')
            );

            expect(serverInputs).toEqual([]);
        }
    );

    it('keeps app code out of api-v1 and the packages it is built from', () => {
        const directoryByName = readRepositoryDirectoryByName();
        const allowedDirectories = ['apps/api-v1', ...API_PACKAGES];
        const outsideImports = ['apps/api-v1/src', ...API_PACKAGES].flatMap(readSourceFiles).flatMap((importer) =>
            readImportedSpecifiers(importer).flatMap((specifier) => {
                const target = resolveRepositoryPath(importer, specifier, directoryByName);
                return target && !allowedDirectories.some((directory) => target.startsWith(`${directory}/`))
                    ? [{ importer, target }]
                    : [];
            })
        );
        const importedTargets = new Set(outsideImports.map(({ target }) => target));

        expect(
            {
                newImports: outsideImports
                    .filter(({ target }) => !REMAINING_OUTSIDE_IMPORTS.includes(target))
                    .map(({ importer, target }) => `${importer} imports ${target}`),
                staleLines: REMAINING_OUTSIDE_IMPORTS.filter((target) => !importedTargets.has(target))
            },
            'Rallar Server holds no app code (RM19). newImports: remove the import, do not add it to ' +
                'REMAINING_OUTSIDE_IMPORTS; for a file already listed there, write the import with its file extension. ' +
                'staleLines: nothing imports the file any more, delete its line there'
        ).toEqual({ newImports: [], staleLines: [] });
    }, 20_000);
});

function readJsonObject(filePath: string): ApiJsonObject {
    return requireObject(JSON.parse(readFileSync(path.join(repoRoot, filePath), 'utf8')));
}

function requireObject(value: ApiJsonValue): ApiJsonObject {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new TypeError('Expected a configuration or module graph object');
    }
    return value as ApiJsonObject;
}
