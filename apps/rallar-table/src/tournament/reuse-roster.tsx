import { createContext, useContext } from 'react';

import { isComplete } from './draw.ts';
import type { TournamentView } from './roster.ts';
import type { TournamentActions } from './use-tournament.ts';

interface NextGameNightDraft {
    readonly names: readonly string[];
    readonly reviewing: boolean;
    keep(names: readonly string[]): void;
    remove(index: number): void;
    host(): void;
}

export const NextGameNight = createContext<NextGameNightDraft | null>(null);

interface ReuseRosterProps extends Pick<TournamentActions, 'submit'> {
    readonly view: TournamentView;
}

export function ReuseRoster({ view, submit }: ReuseRosterProps) {
    const draft = useContext(NextGameNight);
    if (!draft) {
        return null;
    }
    const { names, keep, remove, reviewing } = draft;
    if (view.cup) {
        if (!view.cup.draw.matches.every(isComplete)) {
            return null;
        }
        const manual = view.entrants.filter((player) => !player.personal).map((player) => player.label);
        if (!manual.length) {
            return null;
        }
        return names.length && !reviewing
            ? (
                <>
                    <p role="status">Names kept in this tab. Return to the lobby and close Game Night to host again.</p>
                    <button onClick={() => keep([])}>Discard names</button>
                </>
            )
            : (
                <>
                    <p>
                        Keep only names entered without a phone until you reload or leave this tab. Players with phones
                        must join again.
                    </p>
                    <button onClick={() => keep(manual)}>Keep manual names for next Game Night</button>
                </>
            );
    }
    if (!names.length || !reviewing) {
        return null;
    }
    async function add(name: string, index: number) {
        if (await submit({ type: 'add', name, publicName: false })) {
            remove(index);
        }
    }
    return (
        <section aria-label="Review previous players">
            <h2>Review previous players</h2>
            <p>Confirm who is here. Ask again before sharing a name publicly.</p>
            <ul>
                {names.map((name, index) => (
                    <li key={index}>
                        <button onClick={() => add(name, index)}>Present · add {name} privately</button>
                    </li>
                ))}
            </ul>
            <button onClick={() => keep([])}>Discard remaining names</button>
        </section>
    );
}
