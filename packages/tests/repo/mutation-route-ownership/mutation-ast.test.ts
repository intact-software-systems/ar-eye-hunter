import { parse } from '@babel/parser';
import { describe, expect, it } from 'vitest';

import {
    asMutationAstNode,
    asMutationAstNodes,
    asTypedMutationAstNode,
    asTypedMutationAstNodes,
    decodeMutationAstNode,
    findMutationAstFunctions,
    findMutationAstNodes,
    isMutationAstFunction,
    readMutationAstFunctionName,
    readMutationAstMemberName,
    readMutationAstName,
    readMutationAstNumber,
    readMutationAstPosition,
    readMutationAstSlots,
    readMutationAstString,
    readMutationAstValues,
    unwrapMutationAstExpression,
    walkMutationAst,
    type MutationAstNode
} from './mutation-ast.ts';

describe('Mutation AST parse boundary', () => {
    it('decodes the program Babel parses', () => {
        const program = decodeMutationAstNode(parse('let active = true;', { sourceType: 'module' }).program);

        expect(program?.type).toBe('Program');
        expect(Array.isArray(program?.body)).toBe(true);
    });

    it('decodes a record without a type, as the loose node guards always have', () => {
        // Babel nests plain records such as `loc` and `TemplateElement.value` inside nodes.
        const record = { cooked: 'text', raw: 'text' };

        expect(decodeMutationAstNode(record)).toBe(record);
    });

    it('rejects values that are not a single object', () => {
        expect(decodeMutationAstNode(undefined)).toBeUndefined();
        expect(decodeMutationAstNode(null)).toBeUndefined();
        expect(decodeMutationAstNode('Program')).toBeUndefined();
        expect(decodeMutationAstNode(1)).toBeUndefined();
        expect(decodeMutationAstNode([{ type: 'Program' }])).toBeUndefined();
    });
});

describe('Mutation AST node guards', () => {
    it('accepts any single record, with or without a type', () => {
        const node: MutationAstNode = { type: 'Identifier', name: 'value' };
        const record = { cooked: 'text' };

        expect(asMutationAstNode(node)).toBe(node);
        expect(asMutationAstNode(record)).toBe(record);
    });

    it('rejects lists, scalars and empty fields', () => {
        expect(asMutationAstNode([{ type: 'Identifier' }])).toBeUndefined();
        expect(asMutationAstNode('Identifier')).toBeUndefined();
        expect(asMutationAstNode(0)).toBeUndefined();
        expect(asMutationAstNode(0n)).toBeUndefined();
        expect(asMutationAstNode(false)).toBeUndefined();
        expect(asMutationAstNode(null)).toBeUndefined();
        expect(asMutationAstNode(undefined)).toBeUndefined();
    });

    it('accepts only records with a string type when typed nodes are required', () => {
        // Routing reads registrations through the strict guard, so plain records such as `loc` never pass as nodes.
        const node: MutationAstNode = { type: 'Identifier', name: 'value' };

        expect(asTypedMutationAstNode(node)).toBe(node);
        expect(asTypedMutationAstNode({ cooked: 'text' })).toBeUndefined();
        expect(asTypedMutationAstNode({ type: 1 })).toBeUndefined();
        expect(asTypedMutationAstNode([node])).toBeUndefined();
        expect(asTypedMutationAstNode(undefined)).toBeUndefined();
    });

    it('keeps only the typed nodes of a list', () => {
        const node: MutationAstNode = { type: 'Identifier', name: 'value' };

        expect(asTypedMutationAstNodes([node, { cooked: 'text' }, null, [node]])).toEqual([node]);
        expect(asTypedMutationAstNodes(node)).toEqual([]);
    });

    it('keeps the records of a list and drops its holes and scalars', () => {
        const first: MutationAstNode = { type: 'Identifier', name: 'first' };
        const second: MutationAstNode = { type: 'Identifier', name: 'second' };

        expect(asMutationAstNodes([first, null, 'text', [second], second])).toEqual([first, second]);
        expect(asMutationAstNodes(first)).toEqual([]);
        expect(asMutationAstNodes(undefined)).toEqual([]);
    });

    it('keeps every slot of a list so argument positions survive holes', () => {
        // `call(a, , b)` parses to an argument list with a null hole in the middle.
        const first: MutationAstNode = { type: 'Identifier', name: 'first' };
        const last: MutationAstNode = { type: 'Identifier', name: 'last' };

        expect(readMutationAstSlots([first, null, last])).toEqual([first, undefined, last]);
        expect(readMutationAstSlots(first)).toEqual([]);
    });

    it('reads a list field as its raw values and anything else as an empty list', () => {
        // Execution walks a parameter or argument list as written, holes and scalars included.
        const node: MutationAstNode = { type: 'Identifier', name: 'value' };
        const values = [node, null, 'text', [node]];

        expect(readMutationAstValues(values)).toBe(values);
        expect(readMutationAstValues(node)).toEqual([]);
        expect(readMutationAstValues(undefined)).toEqual([]);
    });
});

describe('Mutation AST readers', () => {
    it('reads a name and falls back to the empty string', () => {
        expect(readMutationAstName({ type: 'Identifier', name: 'value' })).toBe('value');
        expect(readMutationAstName({ type: 'StringLiteral', value: 'value' })).toBe('');
        expect(readMutationAstName({ type: 'Identifier', name: 1 })).toBe('');
        expect(readMutationAstName(undefined)).toBe('');
    });

    it('reads a string value and reports its absence as undefined', () => {
        expect(readMutationAstString({ type: 'StringLiteral', value: 'value' })).toBe('value');
        expect(readMutationAstString({ type: 'StringLiteral', value: '' })).toBe('');
        expect(readMutationAstString({ type: 'NumericLiteral', value: 1 })).toBeUndefined();
        expect(readMutationAstString({ type: 'Identifier', name: 'value' })).toBeUndefined();
        expect(readMutationAstString('value')).toBeUndefined();
    });

    it('reads the value of a numeric literal only', () => {
        expect(readMutationAstNumber({ type: 'NumericLiteral', value: 2 })).toBe(2);
        expect(readMutationAstNumber({ type: 'StringLiteral', value: '2' })).toBeUndefined();
        expect(readMutationAstNumber({ type: 'BigIntLiteral', value: 2n })).toBeUndefined();
        expect(readMutationAstNumber(2)).toBeUndefined();
    });
});

describe('Mutation AST expressions', () => {
    function readExpression(source: string): MutationAstNode | undefined {
        const program = decodeMutationAstNode(parse(source, { sourceType: 'module', plugins: ['typescript'] }).program);
        const statement = asMutationAstNodes(program?.body)[0];
        return asMutationAstNode(statement?.expression);
    }

    it('unwraps type assertions, non-null assertions and parentheses down to the inner expression', () => {
        const expression = readExpression('((target as Repository)!);');

        expect(unwrapMutationAstExpression(expression)).toMatchObject({ type: 'Identifier', name: 'target' });
    });

    it('keeps every other expression, and an absent one, as it is', () => {
        // An awaited value is a different runtime value, so the unwrap must not look through it.
        const awaited = readExpression('async () => await target;');
        const call = readExpression('call(target);');

        expect(unwrapMutationAstExpression(call)).toBe(call);
        expect(unwrapMutationAstExpression(asMutationAstNode(awaited?.body))?.type).toBe('AwaitExpression');
        expect(unwrapMutationAstExpression(undefined)).toBeUndefined();
    });

    it('reads a member property name and nothing for any other node', () => {
        expect(readMutationAstMemberName(readExpression('repository.save;'))).toBe('save');
        expect(readMutationAstMemberName(readExpression('repository?.save;'))).toBe('save');
        expect(readMutationAstMemberName(readExpression('save;'))).toBe('');
        expect(readMutationAstMemberName(undefined)).toBe('');
    });

    it('recognizes every function form a body can belong to', () => {
        const functions = [
            'function named() {}',
            '(function () {});',
            '(() => undefined);',
            '({ method() {} });',
            'class Owner { method() {} }',
            'class Owner { #hidden() {} }'
        ];
        const found: string[] = [];
        for (const source of functions) {
            const program = decodeMutationAstNode(parse(source, { sourceType: 'module' }).program);
            walkMutationAst(program, (node) => {
                if (isMutationAstFunction(node)) {
                    found.push(node.type);
                }
            });
        }

        expect(found).toEqual([
            'FunctionDeclaration',
            'FunctionExpression',
            'ArrowFunctionExpression',
            'ObjectMethod',
            'ClassMethod',
            'ClassPrivateMethod'
        ]);
        expect(isMutationAstFunction(readExpression('call(target);'))).toBe(false);
        expect(isMutationAstFunction(undefined)).toBe(false);
    });

    it('reads the name a function is declared under and nothing for any other node', () => {
        const program = decodeMutationAstNode(
            parse(
                'function first() {} const second = () => 1; const third = { fourth: function () {}, fifth() {} }; class Sixth { seventh() {} } const value = 1;',
                { sourceType: 'module' }
            ).program
        );
        const names = findMutationAstNodes(program, (node) => readMutationAstFunctionName(node) !== '').map(
            readMutationAstFunctionName
        );

        expect(names).toEqual(['first', 'second', 'fourth', 'fifth', 'seventh']);
    });

    it('finds the functions declared under a name, as the function nodes themselves', () => {
        const program = decodeMutationAstNode(
            parse(
                'function save() {} { const save = () => 1; } const owner = { save: function () {}, save() {} }; class Owner { save() {} } const saveValue = 1; const other = { save: 1 };',
                { sourceType: 'module' }
            ).program
        );

        expect(findMutationAstFunctions(program, 'save').map((node) => node.type)).toEqual([
            'FunctionDeclaration',
            'ArrowFunctionExpression',
            'FunctionExpression',
            'ObjectMethod',
            'ClassMethod'
        ]);
        expect(findMutationAstFunctions(program, '')).toEqual([]);
    });

    it('reads a node source position and sorts a node without one last', () => {
        const expression = readExpression('first; second;');

        expect(readMutationAstPosition(expression!)).toBe(0);
        expect(readMutationAstPosition({ type: 'Identifier', name: 'synthetic' })).toBe(Number.MAX_SAFE_INTEGER);
    });
});

describe('Mutation AST walk', () => {
    it('visits every typed node depth first in field order', () => {
        const program = decodeMutationAstNode(
            parse('first(second); third;', { sourceType: 'module' }).program
        );
        const visited: string[] = [];

        walkMutationAst(program, (node) => {
            visited.push(typeof node.name === 'string' ? `${node.type}:${node.name}` : node.type);
        });

        expect(visited).toEqual([
            'Program',
            'ExpressionStatement',
            'CallExpression',
            'Identifier:first',
            'Identifier:second',
            'ExpressionStatement',
            'Identifier:third'
        ]);
    });

    it('descends through untyped records and nested lists without visiting them', () => {
        const inner: MutationAstNode = { type: 'Identifier', name: 'inner' };
        const visited: MutationAstNode[] = [];

        walkMutationAst({ wrapper: { items: [[inner]] } }, (node) => visited.push(node));

        expect(visited).toEqual([inner]);
    });

    it('skips the metadata fields Babel attaches to nodes', () => {
        // Comments and tokens hold typed records that are not part of the program's structure.
        const comment: MutationAstNode = { type: 'CommentLine', value: 'note' };
        const node: MutationAstNode = {
            type: 'Identifier',
            loc: { start: { type: 'Position' } },
            start: 0,
            end: 1,
            comments: [comment],
            tokens: [comment],
            leadingComments: [comment]
        };
        const visited: string[] = [];

        walkMutationAst(node, (visitedNode) => visited.push(visitedNode.type));

        expect(visited).toEqual(['Identifier', 'CommentLine']);
    });

    it('finds the matching typed nodes in walk order', () => {
        const program = decodeMutationAstNode(
            parse('first(second(third)); fourth();', { sourceType: 'module' }).program
        );

        const calls = findMutationAstNodes(program, (node) => node.type === 'CallExpression');

        expect(calls.map((call) => readMutationAstName(call.callee))).toEqual(['first', 'second', 'fourth']);
        expect(findMutationAstNodes(undefined, () => true)).toEqual([]);
    });
});
