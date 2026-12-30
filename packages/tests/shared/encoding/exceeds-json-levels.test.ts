import { exceedsJsonLevels } from '@shared/encoding/exceeds-json-levels.ts';
import { expect, it } from 'vitest';

it.each([
    ['one level more', '[[{}]]', true],
    ['exactly the levels', '[{}]', false],
    ['many values side by side', '[{},{},[],[]]', false],
    ['brackets inside a string', '["[[[{"]', false],
    ['brackets after an escaped quote', String.raw`["\"[[["]`, false],
    ['a string that ends with an escaped backslash', String.raw`["\\",[[]]]`, true],
    ['a value without levels', '"text"', false],
    ['an empty text', '', false],
    ['a text that is no JSON', '[[[', true]
])('tells a text of more than two levels: %s', (_name, text, exceeds) => {
    expect(exceedsJsonLevels(text, 2)).toBe(exceeds);
});
