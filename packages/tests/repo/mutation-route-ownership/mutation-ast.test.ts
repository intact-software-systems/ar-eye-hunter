import { parse } from '@babel/parser';
import { describe, expect, it } from 'vitest';

import { decodeMutationAstNode } from './mutation-ast.ts';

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
