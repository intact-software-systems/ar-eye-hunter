// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
    expect,
    it,
    onTestFinished
} from 'vitest';

import { LanternCaseBoard } from '../../src/lantern-case/lantern-case-board.tsx';
import { lanternCase } from '../../src/lantern-case/lantern-case.ts';
import { LocalNavigation } from '../../src/local/local-navigation.ts';
import { PassAndPlay, type PassAndPlayProps } from '../../src/local/pass-and-play.tsx';
import { MistPatrolBoard } from '../../src/mist-patrol/mist-patrol-board.tsx';
import { mistPatrol } from '../../src/mist-patrol/mist-patrol.ts';
import type { PartyGame } from '../../src/party/party-game.ts';
import { SignalRunsBoard } from '../../src/signal-runs/signal-runs-board.tsx';
import { signalRuns } from '../../src/signal-runs/signal-runs.ts';
import type { TurnState } from '../../src/table-match.ts';
import { WordFerriesBoard } from '../../src/word-ferries/word-ferries-board.tsx';
import { wordFerries } from '../../src/word-ferries/word-ferries.ts';

function start<P extends TurnState<number>, A, V extends TurnState<number>>(
    definition: PartyGame<P, A, V>,
    Board: PassAndPlayProps<P, A, V>['Board']
) {
    const table = document.createElement('div');
    document.body.append(table);
    const root = createRoot(table);
    const navigation = new LocalNavigation(window, () => {});
    const stop = navigation.listen();
    onTestFinished(() => {
        stop();
        root.unmount();
        table.remove();
    });
    navigation.setup();
    const game = { name: definition.id, image: definition.id + '.svg', duration: '5 min' };
    flushSync(() => root.render(<PassAndPlay game={game} navigation={navigation} definition={definition} Board={Board} />));

    function click(label: string) {
        const button = Array.from(table.querySelectorAll('button')).find((choice) =>
            choice.textContent === label || choice.getAttribute('aria-label') === label
        );
        if (!button) {
            throw new Error('Missing ' + label);
        }
        flushSync(() => button.click());
    }
    function cover() {
        window.dispatchEvent(new Event('pagehide'));
        expect(table.querySelector('[aria-label$=" board"]')).toBeNull();
    }
    click('Pass and play');
    flushSync(() => table.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    click('Start game →');
    click('Ready · Player 1');
    return { table, click, cover };
}

it('restores the exact loaded cargo tile and clears the word after passing', () => {
    const { table, click, cover } = start(wordFerries, WordFerriesBoard);
    const tile = () => table.querySelector<HTMLButtonElement>('[aria-label="Your cargo"] button')!;
    const word = () => table.querySelector<HTMLInputElement>('[aria-label="Cargo word"]')!;
    const letter = tile().textContent;
    flushSync(() => tile().click());
    cover();
    expect(table.querySelector('[aria-label="Cargo word"]')).toBeNull();
    click('Ready · Player 1');
    expect(word().value).toBe(letter);
    expect(tile().disabled).toBe(true);
    click('Pass crossing');
    click('Ready · Player 2');
    expect(word().value).toBe('');
    click('Pass crossing');
    click('Ready · Player 1');
    expect(word().value).toBe('');
});

it('resumes route edits, selection and undo only on the current rack', () => {
    const { table, click, cover } = start(signalRuns, SignalRunsBoard);
    const rack = () => table.querySelectorAll<HTMLButtonElement>('[aria-label="Your rack"] button');
    click(rack()[0].textContent);
    click('New route');
    const selected = rack()[0].textContent;
    click(selected);
    cover();
    click('Ready · Player 1');
    expect(rack()).toHaveLength(4);
    expect(rack()[0].textContent).toBe(selected);
    expect(rack()[0].getAttribute('aria-pressed')).toBe('true');
    click('Undo');
    expect(rack()).toHaveLength(5);
    click(selected);
    click('Draw tile');
    click('Ready · Player 2');
    expect(table.querySelector('[aria-label="Your rack"] [aria-pressed=true]')).toBeNull();
});

it('restores patrol deployment and keeps it private from the next captain', () => {
    const { table, click, cover } = start(mistPatrol, MistPatrolBoard);
    click('Change formation');
    cover();
    const ready = Array.from(table.querySelectorAll('button')).find((button) => button.textContent === 'Ready · Player 1')!;
    flushSync(() => ready.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })));
    expect(table.querySelector('[aria-label="Mist Patrol board"]')).toBeNull();
    click('Ready · Player 1');
    expect(table.textContent).toContain('Choose your row · 2/6');
    click('Deploy patrol');
    click('Ready · Player 2');
    expect(table.textContent).toContain('Choose your row · 1/6');
});

it('keeps a partial conclusion under cover and clears it even for consecutive investigations', () => {
    const { table, click, cover } = start(lanternCase, LanternCaseBoard);
    const choices = () => Array.from(table.querySelectorAll('[aria-label="Lantern Case board"] [aria-pressed=true]'), (button) => button.textContent);
    click('Jun');
    click('Mill');
    cover();
    click('Ready · Player 1');
    expect(choices()).toEqual(['Jun', 'Mill']);
    click('Bell');
    click('Seal conclusion');
    click('Ready · Player 2');
    expect(choices()).toEqual([]);
    click('Jun');
    click('Inspect roster');
    expect(table.textContent).toContain('Player 2’s turn');
    expect(choices()).toEqual([]);
    click('Jun');
    click('Mill');
    click('Bell');
    click('Seal conclusion');
    click('Rematch');
    click('Ready · Player 2');
    expect(choices()).toEqual([]);
});
