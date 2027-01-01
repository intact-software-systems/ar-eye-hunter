// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import type { BeaconWord } from '../../../apps/rallar-party/beacon-course.ts';
import { BeaconInput, BeaconWarmup } from '../../../apps/rallar-party/src/beacon-input.tsx';

const container = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const island: BeaconWord = { display: '島', reading: 'しま', target: 'しま', accepted: ['しま'], points: 2 };
const wave: BeaconWord = { display: 'bølge', reading: 'bølge', target: 'bølge', accepted: ['bølge'], points: 5 };

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

function renderRace(props: Omit<Parameters<typeof BeaconInput>[0], 'preview'>) {
    act(() => root.render(createElement(BeaconInput, { ...props, preview: props.word })));
    const field = container.querySelector('input');
    if (!field) {
        throw new Error('Missing race input');
    }
    field.focus();
    return field;
}

function edit(field: HTMLInputElement, value: string, inputType = 'insertText') {
    act(() => {
        field.value = value;
        field.dispatchEvent(
            new InputEvent('input', {
                bubbles: true,
                inputType,
                data: value,
                isComposing: inputType === 'insertCompositionText'
            })
        );
    });
}

function compose(field: HTMLInputElement, type: 'compositionstart' | 'compositionend', data = '') {
    act(() => {
        field.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { data }));
    });
}

it('credits only committed readings, once, and ignores cancellations and commits after closure', () => {
    const words: string[] = [];
    const props = {
        language: 'ja',
        course: 'ja-kana',
        word: island,
        disabled: false,
        onWord: (text: string) => words.push(text)
    } as const;
    const field = renderRace(props);
    compose(field, 'compositionstart');
    edit(field, 'しま', 'insertCompositionText');
    expect(words).toEqual([]);
    compose(field, 'compositionend');
    expect(field.value).toBe('');
    expect(words).toEqual([]);

    compose(field, 'compositionstart');
    edit(field, 'シマ', 'insertCompositionText');
    compose(field, 'compositionend', 'シマ');
    compose(field, 'compositionend', 'シマ');
    edit(field, 'シマ', 'insertFromComposition');
    expect(field.value).toBe('');
    expect(words).toEqual(['シマ']);

    compose(field, 'compositionstart');
    edit(field, 'しま', 'insertCompositionText');
    renderRace({ ...props, disabled: true });
    compose(field, 'compositionend', 'しま');
    expect(words).toEqual(['シマ']);
});

it('keeps an alternate spelling and focus through a menu language change and accepts corrections', () => {
    const words: string[] = [];
    const word = { ...island, target: 'shima', accepted: ['shima', 'sima'], points: 5 };
    const props = {
        language: 'en',
        course: 'ja-romaji',
        word,
        disabled: false,
        onWord: (text: string) => words.push(text)
    } as const;
    const field = renderRace(props);
    edit(field, 'si');
    expect(container.textContent).toContain('sima');
    expect(field.getAttribute('aria-invalid')).toBe('false');
    renderRace({ ...props, language: 'nb' });
    expect(field.value).toBe('si');
    edit(field, 'six');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    edit(field, 'si', 'deleteContentBackward');
    edit(field, 'sima');
    edit(field, ' ');
    expect(words).toEqual(['sima']);
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
});

it('inserts Norwegian keys at a selection and keeps the draft private on paste, drop or autofill', () => {
    const words: string[] = [];
    const field = renderRace({
        language: 'nb',
        course: 'nb',
        word: wave,
        disabled: false,
        onWord: (text) => words.push(text)
    });
    edit(field, 'bo');
    for (const inputType of ['insertFromPaste', 'insertFromDrop', 'insertReplacementText', '']) {
        edit(field, 'bølge', inputType);
        expect(field.value).toBe('bo');
    }
    field.setSelectionRange(1, 2);
    const key = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Ø');
    act(() => key?.click());
    expect(field.value).toBe('bø');
    expect(document.activeElement).toBe(field);
    edit(field, 'bølge');
    expect(words).toEqual(['bølge']);
});

it('offers repeatable practice with local feedback', () => {
    act(() => root.render(createElement(BeaconWarmup, { course: 'en', language: 'en' })));
    const field = container.querySelector('input')!;
    const word = container.querySelector('[data-testid="beacon-target"]')!.textContent;
    edit(field, word);
    edit(field, word);
    expect(field.value).toBe('');
    expect(container.textContent).toContain('2');
});

it('respects the text field limit when a player uses on-screen keys', () => {
    act(() => root.render(createElement(BeaconWarmup, { course: 'nb', language: 'en' })));
    const field = container.querySelector('input')!;
    const full = 'ø'.repeat(field.maxLength);
    edit(field, full);
    const key = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Ø');
    act(() => key?.click());
    expect(field.value).toBe(full);
});
