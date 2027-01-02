import { describe, expect, it } from 'vitest';

import { decodeGuestLine, keepNewerLine } from '../../../apps/rallar-stage/src/show/guest-line.ts';
import type { StageLine } from '../../../apps/rallar-stage/src/show/scene.ts';
import { startShow, toNextShow } from '../../../apps/rallar-stage/src/show/show-state.ts';

const started = startShow('Friday quiz', 'a'.repeat(64));
const onStage = (turnId: number, line: StageLine | null) => toNextShow(started, { scene: { kind: 'guest', turnId, principalId: 'maja', name: 'Maja', line } });
const first = { order: 1, text: 'Hello!' };
const second = { order: 2, text: 'Is this on?' };

describe('a line from a guest', () => {
    it('reads back as it was sent', () => {
        const sent = { turnId: 2, line: first };
        expect(decodeGuestLine(JSON.parse(JSON.stringify(sent)))).toEqual(sent);
    });

    it.each([
        ['a whole show', { ...started, scene: { ...started.scene } }],
        ['a line with a name', { turnId: 2, line: first, name: 'The host' }],
        ['no turn', { line: first }],
        ['no text', { turnId: 2, line: { order: 1, text: '  ' } }],
        ['a text that is too long', { turnId: 2, line: { order: 1, text: 'x'.repeat(121) } }],
        ['an order that is no whole number', { turnId: 2, line: { order: 1.5, text: 'Hello!' } }]
    ])('is none with %s', (_, payload) => {
        expect(decodeGuestLine(payload)).toBeUndefined();
    });
});

describe('a state from the host', () => {
    it('does not bring back an older line of the same turn', () => {
        expect(keepNewerLine(onStage(2, first), onStage(2, second)).scene).toMatchObject({ line: second });
        expect(keepNewerLine(onStage(2, null), onStage(2, first)).scene).toMatchObject({ line: first });
    });

    it('brings its own line when that is the newer one, or belongs to another turn', () => {
        expect(keepNewerLine(onStage(2, second), onStage(2, first)).scene).toMatchObject({ line: second });
        expect(keepNewerLine(onStage(9, null), onStage(2, second)).scene).toMatchObject({ line: null });
    });

    it('ends a turn whatever line came last', () => {
        expect(keepNewerLine(started, onStage(2, second))).toBe(started);
    });
});
