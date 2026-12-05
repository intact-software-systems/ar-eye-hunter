import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findUnknownUsages } from '../../../scripts/repo-style-check/contract-rules.mjs';
import { estimateCyclomaticComplexity, extractRouteHandlerRanges } from '../../../scripts/repo-style-check/factory-route-rules.mjs';
import { isTestRunnerConfigFile } from '../../../scripts/repo-style-check/repository-scan.mjs';
import { findMatchingBrace } from '../../../scripts/repo-style-check/source-text.mjs';

const repoRoot = process.cwd();
const checkerPath = path.join(repoRoot, 'scripts/repo-style-check.mjs');
const fixtureRoots: string[] = [];

afterEach(() => {
    for (const fixtureRoot of fixtureRoots.splice(0)) {
        rmSync(fixtureRoot, { recursive: true, force: true });
    }
});

describe('repo style checker', () => {
    it('warns for optional command fields even when a decoder supplies defaults', () => {
        const fixtureRoot = createFixture({
            'command.ts': [
                'interface CreateThingCommand {',
                '  readonly mode?: string;',
                '}',
                '',
                'function toCreateThingCommand(mode?: string): CreateThingCommand {',
                '  return { mode: mode ?? \'default\' };',
                '}'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('Command model CreateThingCommand contains optional fields');
    });

    it('does not treat a commented or quoted optional command field as a command field', () => {
        const fixtureRoot = createFixture({
            'command.ts': [
                'interface CreateThingCommand {',
                '  // readonly mode?: string;',
                '  readonly note: \'mode?: string\';',
                '  readonly id: string;',
                '}'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    it('names the real optional command field and not one that exists only in a comment or string', () => {
        const fixtureRoot = createFixture({
            'command.ts': [
                'interface CreateThingCommand {',
                '  // readonly mode?: string;',
                '  readonly note: \'mode?: string\';',
                '  readonly kept?: string;',
                '}'
            ].join('\n')
        });

        const result = runChecker(fixtureRoot);
        expect(result).toContain('Command model CreateThingCommand contains optional fields');
        expect(result).toContain('readonly kept?: string');
        expect(result).not.toContain('mode?:');
    });

    it('keeps plain-object type guidance disabled unless explicitly requested', () => {
        const fixtureRoot = createFixture({
            'contract.ts': ['type Thing = {', '  readonly value: string;', '};'].join('\n')
        });

        expect(runChecker(fixtureRoot)).not.toContain('plain object contract');
        expect(runChecker(fixtureRoot, '--object-interfaces')).toContain('plain object contract');
    });

    it('warns for type aliases that only rename an existing named type', () => {
        const fixtureRoot = createFixture({
            'account-alias.ts': [
                'interface Account {',
                '  readonly id: string;',
                '}',
                '',
                'export type AccountDto = Account;',
                'type RouteInput = CreateAccounts.Input;'
            ].join('\n')
        });

        const result = runChecker(fixtureRoot);
        expect(result).toContain('[types.rename-alias]');
        expect(result).toContain('Type alias "AccountDto" at line 5 only renames "Account"');
        expect(result).toContain('Type alias "RouteInput" at line 6');
        expect(result).toContain('only renames "CreateAccounts.Input"');
    });

    it('keeps semantic type expressions and primitive aliases unflagged', () => {
        const fixtureRoot = createFixture({
            'account-vocabulary.ts': [
                'export type VertexId = string;',
                'export type AccountStatus = \'pending\' | \'complete\';',
                'export type AccountRows = ReadonlyArray<string>;',
                'export type AccountPair = [string, number];',
                'type AccountKey = keyof CreateAccounts.Input;'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    it('warns for runtime members inside an associated namespace', () => {
        const fixtureRoot = createFixture({
            'create-accounts.ts': [
                'export namespace CreateAccounts {',
                '  export interface Input {',
                '    readonly name: string;',
                '  }',
                '',
                '  export function submitInput(): void {}',
                '}',
                '',
                'export class CreateAccounts {}'
            ].join('\n')
        });

        const result = runChecker(fixtureRoot);
        expect(result).toContain('[types.runtime-namespace]');
        expect(result).toContain('Namespace "CreateAccounts" at line 1 contains 1 runtime member');
        expect(result).toContain('first at line 6');
    });

    it('does not treat a commented or quoted namespace member as a runtime member', () => {
        const fixtureRoot = createFixture({
            'create-accounts.ts': [
                'export namespace CreateAccounts {',
                '  // export function hidden(): void {}',
                '  export type Note = \'export const hidden = 1\';',
                '}',
                '',
                'export class CreateAccounts {}'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    it('reports a real namespace runtime member after a commented one', () => {
        const fixtureRoot = createFixture({
            'create-accounts.ts': [
                'export namespace CreateAccounts {',
                '  // export function hidden(): void {}',
                '  export type Note = \'export const hidden = 1\';',
                '  export function submitInput(): void {}',
                '}',
                '',
                'export class CreateAccounts {}'
            ].join('\n')
        });

        const result = runChecker(fixtureRoot);
        expect(result).toContain('[types.runtime-namespace]');
        expect(result).toContain('contains 1 runtime member');
        expect(result).toContain('first at line 4');
    });

    it('keeps type-only namespaces and ambient declarations unflagged', () => {
        const fixtureRoot = createFixture({
            'group-invite-contracts.ts': [
                'export namespace GroupInvite {',
                '  export interface Input {',
                '    readonly groupRef: string;',
                '  }',
                '',
                '  export type Result = Input | undefined;',
                '}',
                '',
                'declare namespace AmbientInvite {',
                '  const runtimeShaped: number;',
                '}'
            ].join('\n'),
            'ambient-vocabulary.d.ts': ['export type AccountDto = Account;', 'export enum AccountStatus {', '  Pending,', '}'].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    it('warns for TypeScript enum declarations', () => {
        const fixtureRoot = createFixture({
            'account-status.ts': ['export enum AccountStatus {', '  Pending,', '  Complete,', '}'].join('\n')
        });

        const result = runChecker(fixtureRoot);
        expect(result).toContain('[types.enum-declaration]');
        expect(result).toContain('TypeScript enum "AccountStatus" at line 1');
    });

    it('keeps output-contract naming disabled unless explicitly requested', () => {
        const fixtureRoot = createFixture({
            'computed.ts': ['function computeThing() {', '  return { first: 1, second: 2 };', '}'].join('\n')
        });

        expect(runChecker(fixtureRoot)).not.toContain('without an explicit output contract');
        expect(runChecker(fixtureRoot, '--output-contracts')).toContain('without an explicit output contract');
    });

    it('does not require TypeScript output contracts in JavaScript modules', () => {
        const fixtureRoot = createFixture({
            'computed.mjs': ['export function computeThing() {', '  return { first: 1, second: 2 };', '}'].join('\n')
        });

        expect(runChecker(fixtureRoot, '--output-contracts')).not.toContain('without an explicit output contract');
    });

    it('warns for an inline object return type when output checks are requested', () => {
        const fixtureRoot = createFixture({
            'computed.ts': ['function computeThing(): { first: number; second: number } {', '  return { first: 1, second: 2 };', '}'].join('\n')
        });

        expect(runChecker(fixtureRoot, '--output-contracts')).toContain('Function computeThing');
    });

    it('warns for an inline object inside an async return type', () => {
        const fixtureRoot = createFixture({
            'computed.ts': [
                'async function computeThing(): Promise<{ first: number; second: number }> {',
                '  return { first: 1, second: 2 };',
                '}'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot, '--output-contracts')).toContain('Function computeThing');
    });

    it('recognizes named output contracts on overloaded functions', () => {
        const fixtureRoot = createFixture({
            'computed.ts': [
                'interface FirstInput { readonly kind: \'first\'; }',
                'interface SecondInput { readonly kind: \'second\'; }',
                'interface Computed { readonly first: number; readonly second: number; }',
                '',
                'function computeThing(input: FirstInput & { readonly selected: true }): Computed;',
                'function computeThing(input: SecondInput & { readonly selected: true }): Computed;',
                'function computeThing(input: FirstInput | SecondInput): Computed {',
                '  return { first: input.kind.length, second: 2 };',
                '}'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot, '--output-contracts')).not.toContain('without an explicit output contract');
    });

    it('does not report unknown when the word only appears in a string', () => {
        const fixtureRoot = createFixture({
            'message.ts': 'const message = \'Normalize unknown values at the boundary.\';'
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    it('reports unknown after an apostrophe inside a line comment', () => {
        const fixtureRoot = createFixture({
            'reject.ts': [
                '// the engine\'s own isWork -> runnable path',
                'export const onReject = (reason: unknown): void => {',
                '  throw reason;',
                '};'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('Review unknown at line 2');
    });

    it('reports unknown after an apostrophe inside a block comment', () => {
        const fixtureRoot = createFixture({
            'reject.ts': [
                '/* the engine\'s own isWork -> runnable path */',
                'export const onReject = (reason: unknown): void => {',
                '  throw reason;',
                '};'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('Review unknown at line 2');
    });

    it('does not report unknown when the word only appears in a comment', () => {
        const fixtureRoot = createFixture({
            'notes.ts': [
                '// this boundary once accepted unknown',
                '/* and this one returned unknown too */',
                'export const total = 1;'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    it('does not read a URL inside a string as a line comment', () => {
        const fixtureRoot = createFixture({
            'reject.ts': [
                'export const endpoint = \'http://example.com\';',
                'export const onReject = (reason: unknown): void => {',
                '  throw reason;',
                '};'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('Review unknown at line 2');
    });

    it('reports unknown on the same line as a URL inside a string', () => {
        const fixtureRoot = createFixture({
            'reject.ts': 'export const endpoint = \'http://example.com\'; const value: unknown = endpoint;\n'
        });

        expect(runChecker(fixtureRoot)).toContain('Review unknown at line 1');
    });

    it('does not report unknown after a URL slash inside a string', () => {
        const fixtureRoot = createFixture({
            'reject.ts': 'export const endpoint = \'http://example.com/unknown\';\n'
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    it('recovers quote state at the end of a line holding an unpaired quote', () => {
        const fixtureRoot = createFixture({
            'reject.ts': [
                'export const quotePattern = /[\'"]/u;',
                'export const onReject = (reason: unknown): void => {',
                '  throw reason;',
                '};'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('Review unknown at line 2');
    });

    it('reports unknown after a regexp that contains two slashes', () => {
        const fixtureRoot = createFixture({
            'reject.ts': [
                'export const pattern = /http:\\/\\//; const hidden = /unknown/;',
                'export const onReject = (reason: unknown): void => {',
                '  throw reason;',
                '};'
            ].join('\n')
        });

        const result = runChecker(fixtureRoot);
        expect(result).toContain('Review unknown at line 2');
        expect(result).not.toContain('Review unknown at line 1');
    });

    it('reports division by unknown and ignores unknown inside a returned regexp', () => {
        const fixtureRoot = createFixture({
            'ratio.ts': [
                'export function measure(total: number): number {',
                '  const ratio = total / unknown;',
                '  return ratio;',
                '}',
                'export function pattern(): RegExp {',
                '  return /unknown/;',
                '}'
            ].join('\n')
        });

        const result = runChecker(fixtureRoot);
        expect(result).toContain('Review unknown at line 2');
        expect(result).not.toContain('Review unknown at line 6');
    });

    it('does not report unknown inside a backslash-continued string', () => {
        const fixtureRoot = createFixture({
            'reject.ts': [
                'export const text = \'foo\\',
                'unknown inside\';',
                'export const onReject = (reason: unknown): void => {',
                '  throw reason;',
                '};'
            ].join('\n')
        });

        const result = runChecker(fixtureRoot);
        expect(result).toContain('Review unknown at line 3');
        expect(result).not.toContain('Review unknown at line 2');
    });

    it('closes a block comment when the star and slash are on separate lines', () => {
        const usages = findUnknownUsages([
            '/* mutation\'s *',
            '/',
            'export const onReject = (reason: unknown): void => {'
        ]);

        expect(usages.map((usage) => usage.line)).toEqual([3]);
    });

    it('matches the real closing brace when a string and a comment contain braces', () => {
        const other = 'function short(): void { return; }';
        const source = [
            'function readValue(input: string): string {',
            '  const text = \'brace } inside\';',
            '  /* comment } inside */',
            '  return input;',
            '}'
        ].join('\n');
        const opening = source.indexOf('{');
        const closing = source.lastIndexOf('}');

        expect(findMatchingBrace(other, other.indexOf('{'))).toBe(other.lastIndexOf('}'));
        expect(findMatchingBrace(source, opening)).toBe(closing);
        expect(findMatchingBrace(source, opening)).toBe(closing);
    });

    it('does not report synthetic TypeScript inside a multiline template literal', () => {
        const fixtureRoot = createFixture({
            'message.ts': [
                'const syntheticTypeScript = `',
                'interface Handler { handle(input: unknown): unknown; }',
                '`;'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    it('still reports unknown inside a multiline template interpolation', () => {
        const fixtureRoot = createFixture({
            'message.ts': [
                'declare const input: string;',
                'const message = `value: ${input as unknown}`;'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('Review unknown at line 2');
    });

    it('does not report unknown inside a nested template string', () => {
        const fixtureRoot = createFixture({
            'message.ts': 'const message = `outer ${`inner unknown`}`;'
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    it('reports unknown inside a nested template interpolation', () => {
        const fixtureRoot = createFixture({
            'message.ts': [
                'declare const value: string;',
                'const message = `outer ${`inner ${value as unknown}`}`;'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('Review unknown at line 2');
    });

    it('does not report unknown consumed by a validating decoder boundary', () => {
        const fixtureRoot = createFixture({
            'decode-account.ts': [
                'interface Account { readonly id: string; }',
                '',
                'export function decodeAccount(value: unknown): Account {',
                '  if (typeof value !== \'object\' || value === null || !(\'id\' in value)) {',
                '    throw new Error(\'Invalid account\');',
                '  }',
                '  const id = value.id;',
                '  if (typeof id !== \'string\') throw new Error(\'Invalid account id\');',
                '  return { id };',
                '}'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    it('does not report unknown consumed by a delegated decoder boundary', () => {
        const fixtureRoot = createFixture({
            'decode-account.ts': [
                'declare function decodeString(value: unknown): string;',
                'interface Account { readonly id: string; }',
                '',
                'export function decodeAccountId(value: unknown): Account {',
                '  return { id: decodeString(value) };',
                '}'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    it('does not report unknown in a decoder contract or type-guard parameter', () => {
        const fixtureRoot = createFixture({
            'account-decoder.ts': [
                'interface Account { readonly id: string; }',
                'export type AccountDecoder = (value: unknown) => Account;',
                '',
                'export function isAccount(value: unknown): value is Account {',
                '  return typeof value === \'object\' && value !== null && \'id\' in value;',
                '}'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    it('does not report unknown in a decoder callback contract', () => {
        const fixtureRoot = createFixture({
            'decode-array.ts': [
                'export function decodeArray<V>(',
                '  value: readonly unknown[],',
                '  decode: (entry: unknown) => V',
                '): readonly V[] {',
                '  return value.map((entry) => decode(entry));',
                '}'
            ].join('\n')
        });

        const result = runChecker(fixtureRoot);
        expect(result).toContain('[boundary.unknown]');
        expect(result).toContain('1 non-blocking issues found');
    });

    it('still reports unknown when a decoder name disguises coercion', () => {
        const fixtureRoot = createFixture({
            'decode-account.ts': [
                'export function decodeAccountId(value: unknown): string {',
                '  return String(value);',
                '}'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('[boundary.unknown]');
    });

    it('still reports unknown returned from an otherwise validating decoder', () => {
        const fixtureRoot = createFixture({
            'decode-record.ts': [
                'export function decodeRecord(value: unknown): Record<string, unknown> {',
                '  if (typeof value !== \'object\' || value === null) throw new Error(\'Invalid record\');',
                '  return value as Record<string, unknown>;',
                '}'
            ].join('\n')
        });

        const result = runChecker(fixtureRoot);
        expect(result).toContain('[boundary.unknown]');
        expect(result).toContain('2 non-blocking issues found');
    });

    it('counts an else-if branch once in estimated cyclomatic complexity', () => {
        const fixtureRoot = createFixture({
            'route.ts': [
                'app.get(\'/thing\', () => {',
                '  if (value === 1) return 1;',
                '  else if (value === 2) return 2;',
                '  else if (value === 3) return 3;',
                '  else if (value === 4) return 4;',
                '  else if (value === 5) return 5;',
                '  else if (value === 6) return 6;',
                '  else if (value === 7) return 7;',
                '  return 0;',
                '});'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).not.toContain('has complexity');
    });

    it('counts a catch block that omits the error binding', () => {
        expect(estimateCyclomaticComplexity('try {} catch {}')).toBe(2);
    });

    it('does not attach an expression-bodied route to the next block handler', () => {
        const source = [
            'app.get(\'/short\', async (context) => context.json({ ok: true }));',
            'app.post(\'/long\', async () => {',
            '  return response;',
            '});'
        ].join('\n');

        expect(extractRouteHandlerRanges(source)).toHaveLength(1);
    });

    it('excludes generated declaration files from production warnings', () => {
        const generatedLines = Array.from({ length: 450 }, (_, index) => `export interface Generated${index} { readonly value: string; }`);
        const fixtureRoot = createFixture({
            'schema.generated.d.ts': generatedLines.join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    // Tests are in scope for the standard, so the full checker reports them. Enforcement is staged
    // separately in the changed-range gate; this checker is warning-only either way.
    it('reports test and mock paths alongside production', () => {
        const flaggedSource = 'function probe(a: string, b: string, c: string, d: string) { return a; }';
        const fixtureRoot = createFixture({
            'tests/example.ts': flaggedSource,
            'mocks/example.ts': flaggedSource
        });

        const output = runChecker(fixtureRoot);

        expect(output).toContain('tests/example.ts');
        expect(output).toContain('mocks/example.ts');
        expect(output).toContain('[function.input-contract]');
    });

    it('still excludes generated artifacts from the checker entirely', () => {
        const flaggedSource = 'function probe(a: string, b: string, c: string, d: string) { return a; }';
        const fixtureRoot = createFixture({
            'schema.generated.ts': flaggedSource,
            'generated/example.ts': flaggedSource
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    it('counts test sources in layout directory counts but never generated ones', () => {
        const fixtureRoot = createFixture({
            ...Object.fromEntries(
                Array.from({ length: 20 }, (_, index) => [`auth-command-${index}.ts`, `export const authCommand${index} = ${index};`])
            ),
            'schema.generated.ts': 'export const generatedSchema = true;',
            ...Object.fromEntries(
                Array.from({ length: 21 }, (_, index) => [`tests/test-command-${index}.ts`, `export const testCommand${index} = ${index};`])
            ),
            ...Object.fromEntries(
                Array.from({ length: 21 }, (_, index) => [`mocks/mock-command-${index}.ts`, `export const mockCommand${index} = ${index};`])
            ),
            ...Object.fromEntries(
                Array.from({ length: 21 }, (_, index) => [
                    `generated/generated-command-${index}.ts`,
                    `export const generatedCommand${index} = ${index};`
                ])
            )
        });

        const result = runChecker(fixtureRoot, '--layout-only');

        // tests/ and mocks/ hold 21 files each and are scanned now, so both are dense enough to
        // report. generated/ holds 21 too and must still contribute nothing.
        expect(result).toContain('[layout.directory-density]');
        expect(result).toContain('/tests');
        expect(result).toContain('/mocks');
        expect(result).not.toContain('/generated');
    });

    it('excludes test-runner configuration files from production warnings', () => {
        const flaggedSource = 'function probe(a: string, b: string, c: string, d: string) { return a; }';
        const fixtureRoot = createFixture({
            'playwright.full-stack.config.ts': flaggedSource,
            'vitest.config.ts': flaggedSource,
            'jest.unit.config.ts': flaggedSource,
            'cypress.config.ts': flaggedSource
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
        expect(readFileSync(path.join(repoRoot, 'docs/repo-human-style-guide.md'), 'utf8')).toMatch(/test-runner\s+configuration files/);
    });

    it('classifies test-runner configuration filenames without regex backtracking', () => {
        expect(isTestRunnerConfigFile('playwright.full-stack.config.ts')).toBe(true);
        expect(isTestRunnerConfigFile('vitest.config.mts')).toBe(true);
        expect(isTestRunnerConfigFile('jest-unit.config.cts')).toBe(true);
        expect(isTestRunnerConfigFile('cypress.config.js')).toBe(true);
        expect(isTestRunnerConfigFile(`jest-${'--'.repeat(32)}!.config.ts`)).toBe(false);
        expect(isTestRunnerConfigFile('jest-.unit.config.ts')).toBe(false);
        expect(isTestRunnerConfigFile('not-jest.config.ts')).toBe(false);
    });

    it('warns when an optional factory hides several defaults', () => {
        const fixtureRoot = createFixture({
            'factory.ts': [
                'interface CreateServerOptions {',
                '  readonly port?: number;',
                '  readonly host?: string;',
                '  readonly secure?: boolean;',
                '}',
                '',
                'export function createServer(options: CreateServerOptions = {}) {',
                '  const port = options.port ?? 8080;',
                '  const host = options.host ?? \'localhost\';',
                '  return { port, host };',
                '}'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('Prefer required factory input and createDefaultServer()');
    });

    it('does not treat commented or quoted factory fields as optional input', () => {
        const fixtureRoot = createFixture({
            'factory.ts': [
                'interface CreateServerOptions {',
                '  // readonly port?: number;',
                '  // readonly host?: string;',
                '  // readonly secure?: boolean;',
                '  readonly label: \'secure?: boolean\';',
                '  readonly port: number;',
                '  readonly host: string;',
                '  readonly secure: boolean;',
                '}',
                '',
                'export function createServer(options: CreateServerOptions = {}) {',
                '  const port = options.port ?? 8080;',
                '  const host = options.host ?? \'localhost\';',
                '  return { port, host };',
                '}'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('PASS (no issues found in this run)');
    });

    it('warns for hidden factory defaults regardless of the input type suffix', () => {
        const fixtureRoot = createFixture({
            'factory.ts': [
                'interface CreateServerInput {',
                '  readonly port?: number;',
                '  readonly host?: string;',
                '  readonly secure?: boolean;',
                '}',
                '',
                'export function createServer(input: CreateServerInput = {}) {',
                '  const port = input.port ?? 8080;',
                '  const host = input.host ?? \'localhost\';',
                '  return { port, host };',
                '}'
            ].join('\n')
        });

        expect(runChecker(fixtureRoot)).toContain('Prefer required factory input and createDefaultServer()');
    });

    it('keeps the checker implementation free of self-reported style findings', () => {
        expect(runChecker(path.join(repoRoot, 'scripts/repo-style-check'))).toContain('PASS (no issues found in this run)');
    });

    it('reports conservative layout warnings by default and isolates them on request', () => {
        const fixtureRoot = createFixture({
            ...Object.fromEntries(
                Array.from({ length: 21 }, (_, index) => [
                    `auth-command-${index}.ts`,
                    index === 0
                        ? `export const authCommand${index} = ${index};\nfunction probe(a: string, b: string, c: string, d: string) { return a; }`
                        : `export const authCommand${index} = ${index};`
                ])
            )
        });

        const layoutOnly = executeChecker(fixtureRoot, '--layout-only');
        expect(layoutOnly.status).toBe(0);
        expect(layoutOnly.stdout).toContain('[layout.directory-density]');
        expect(layoutOnly.stdout).not.toContain('has 4 parameters');

        const defaultRun = executeChecker(fixtureRoot);
        expect(defaultRun.status).toBe(0);
        expect(defaultRun.stdout).toContain('[layout.directory-density]');
        expect(defaultRun.stdout).toContain('has 4 parameters');
    });

    it('adds detailed layout warnings only when requested', () => {
        const fixtureRoot = createFixture({
            'primary-name.ts': 'export function mismatchedName() {}'
        });

        const detailsOff = runChecker(fixtureRoot, '--layout-only');
        expect(detailsOff).not.toContain('layout.primary-export-name');

        const detailsOn = runChecker(fixtureRoot, '--layout-only', '--layout-details');
        expect(detailsOn).toContain('[layout.primary-export-name]');
        expect(detailsOn).toContain('layout.primary-export-name=1');
    });

    it('keeps mjs in file checks without projecting it into layout checks', () => {
        const fixtureRoot = createFixture(
            Object.fromEntries(
                Array.from({ length: 21 }, (_, index) => [
                    `auth-command-${index}.mjs`,
                    index === 0
                        ? 'export const value = 1;\nfunction probe(a, b, c, d) { return a; }'
                        : 'export const value = 1;'
                ])
            )
        );

        expect(runChecker(fixtureRoot)).toContain('has 4 parameters');

        const layoutOnly = runChecker(fixtureRoot, '--layout-only');
        expect(layoutOnly).not.toContain('[layout.directory-density]');
        expect(layoutOnly).not.toContain('[layout.feature-prefix-cluster]');
        expect(layoutOnly).toContain('layout.directory-density=0');
        expect(layoutOnly).toContain('layout.feature-prefix-cluster=0');
    });

    it('caps displayed warnings while preserving full finding and affected-item counts', () => {
        const files = {
            ...Object.fromEntries(
                Array.from({ length: 205 }, (_, index) => [
                    `feature-${index}/wide-input.ts`,
                    `function value${index}(a: string, b: string, c: string, d: string) { return a; }`
                ])
            ),
            'BadOne.ts': 'export const badOne = true;',
            'BadTwo.ts': 'export const badTwo = true;',
            'BadThree.ts': 'export const badThree = true;'
        };
        const result = runChecker(createFixture(files));

        expect(result.split('\n').filter((line) => line.startsWith('WARN: '))).toHaveLength(200);
        expect(result).toContain('6 additional findings not displayed');
        expect(result).toContain('Summary: 206 non-blocking issues found');
        expect(result).toContain('layout.filename-style=3');
    });

    it('keeps warnings non-blocking and rejects unavailable strict mode', () => {
        const fixtureRoot = createFixture({
            'wide-input.ts': 'function value(a: string, b: string, c: string, d: string) { return a; }'
        });

        expect(executeChecker(fixtureRoot).status).toBe(0);
        const strictResult = executeChecker(fixtureRoot, '--strict');
        expect(strictResult.status).toBe(1);
        expect(`${strictResult.stdout}${strictResult.stderr}`).toContain('strict mode is not available');
    });

    it('runs navigation details as a dedicated non-blocking report over repeated roots', () => {
        const firstRoot = createFixture({
            'group-registration.ts': navigationRegistrationFixture('GROUP_UPDATE')
        });
        const secondRoot = createFixture({
            'auth-registration.ts': navigationRegistrationFixture('AUTH_USER_REGISTER')
        });

        const result = executeChecker(
            firstRoot,
            '--root',
            secondRoot,
            '--navigation-details'
        );

        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain('repo-style-check: NAVIGATION WARN');
        expect(result.stdout).toContain('navigation.registration-indirection=2');
        expect(result.stdout).not.toContain('Layout summary:');
    });

    it('fails navigation reporting for invalid CLI arguments', () => {
        const fixtureRoot = createFixture({
            'group-registration.ts': navigationRegistrationFixture('GROUP_UPDATE')
        });
        const result = executeChecker(fixtureRoot, '--navigation-details', '--unknown-option');

        expect(result.status).toBe(1);
        expect(`${result.stdout}${result.stderr}`).toContain('unknown argument: --unknown-option');
    });
});

function createFixture(files: Readonly<Record<string, string>>): string {
    const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'repo-style-fixture-'));
    fixtureRoots.push(fixtureRoot);

    for (const [relativePath, contents] of Object.entries(files)) {
        const filePath = path.join(fixtureRoot, relativePath);
        mkdirSync(path.dirname(filePath), { recursive: true });
        writeFileSync(filePath, contents);
    }

    return fixtureRoot;
}

function runChecker(fixtureRoot: string, ...extraArgs: string[]): string {
    const result = executeChecker(fixtureRoot, ...extraArgs);

    expect(result.status, result.stderr).toBe(0);
    return `${result.stdout}${result.stderr}`;
}

function executeChecker(fixtureRoot: string, ...extraArgs: string[]) {
    return spawnSync(process.execPath, [checkerPath, '--root', fixtureRoot, ...extraArgs], {
        cwd: repoRoot,
        encoding: 'utf8'
    });
}

function navigationRegistrationFixture(typeName: string): string {
    return `
        enum AppInboxType { ${typeName} = '${typeName}' }
        interface AppInboxHandlerRegistry {
            registerHandler(input: {
                readonly type: AppInboxType;
                readonly writeQueuedCommand: (input: unknown) => Promise<unknown>;
            }): void;
        }
        declare const registry: AppInboxHandlerRegistry;
        async function writeQueuedCommand(input: unknown): Promise<unknown> { return input; }
        for (const type of [AppInboxType.${typeName}]) {
            registry.registerHandler({ type, writeQueuedCommand });
        }
    `;
}
