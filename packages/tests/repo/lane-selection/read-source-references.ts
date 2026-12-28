import { readFileSync } from 'node:fs';
import path from 'node:path';

const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|html)$/u;
const STRING_LITERAL = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/gu;
const PATH_IN_TEXT = /(?:\.{1,2}\/|@?[\w-]+\/)[\w@./[\]-]+/gu;
/** Whole-line comments, which name files for a person to read. */
const COMMENT = /^\s*(?:\/\*[\s\S]*?\*\/|\/\/.*$)/gmu;
/** `path.join(root, 'apps/one', 'src/two.ts')` names one file in several literals. */
const JOINED_PATH = /\b(?:join|resolve)\(([^()]*)\)/gu;
const SOURCE_EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '.json'];

/** The workspace aliases of the root `tsconfig.json` and the package names, longest first. */
const PACKAGE_ALIASES: readonly (readonly [prefix: string, directory: string])[] = [
    ['@ar-eye-hunter/shared-', 'packages/shared-'],
    ['@ar-eye-hunter/shared/', 'packages/shared/'],
    ['@ar-eye-hunter/game-assets/', 'packages/game-assets/'],
    ['@ar-eye-hunter/relic-hunters/', 'packages/relic-hunters/'],
    ['@ar-eye-hunter/', 'packages/ar-eye-hunter/'],
    ['@api-v1/', 'apps/api-v1/'],
    [
        '@',
        'packages/'
    ]
];

/**
 * The repository files each source file names in a string: an import, a mocked module, a page or worker URL, a path it
 * opens or a command it starts. It reads text and not syntax, so it can name too much and never misses an import.
 */
export function readSourceReferences(repoRoot: string, files: ReadonlySet<string>): ReadonlyMap<string, ReadonlySet<string>> {
    return new Map(
        [...files].filter((file) => SOURCE_FILE.test(file)).map((file) => {
            const source = readFileSync(path.join(repoRoot, file), 'utf8').replaceAll(COMMENT, '');
            const texts = [...toStringLiterals(source), ...toJoinedPaths(source)].filter((text) => text.includes('/'));
            const named = texts.flatMap((text) => [...text.matchAll(PATH_IN_TEXT)].map(([name]) => toRepositoryFile(file, name, files)));
            return [file, new Set(named.filter((name) => name !== undefined))];
        })
    );
}

function toStringLiterals(source: string): readonly string[] {
    return [...source.matchAll(STRING_LITERAL)].map((match) => match[1] ?? match[2] ?? match[3] ?? '');
}

function toJoinedPaths(source: string): readonly string[] {
    return [...source.matchAll(JOINED_PATH)].map(([, inputs]) => toStringLiterals(inputs).join('/'));
}

function toRepositoryFile(from: string, name: string, files: ReadonlySet<string>): string | undefined {
    if (name.startsWith('.')) {
        return findSourceFile(path.posix.join(path.posix.dirname(from), name), files);
    }
    const alias = PACKAGE_ALIASES.find(([prefix]) => name.startsWith(prefix));
    return findSourceFile(alias === undefined ? name : `${alias[1]}${name.slice(alias[0].length)}`, files);
}

function findSourceFile(name: string, files: ReadonlySet<string>): string | undefined {
    return SOURCE_EXTENSIONS.flatMap((extension) => [`${name}${extension}`, `${name.replace(/\.js$/u, '')}${extension}`])
        .find((candidate) => files.has(candidate));
}
