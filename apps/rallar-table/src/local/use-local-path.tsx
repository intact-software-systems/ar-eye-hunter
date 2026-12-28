import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { catalogue } from '../catalogue.ts';
import type { GameNightScreen } from '../game-night/game-night-navigation.ts';
import type { SavedSetup } from '../library/library-preferences.ts';
import { LocalNavigation, type LocalEntry } from './local-navigation.ts';

export type TableSelection =
    | GameNightScreen
    | { readonly mode: 'scan'; }
    | {
        readonly mode: 'setup';
        readonly previous?: SavedSetup;
        readonly game: typeof catalogue[number];
    }
    | {
        readonly mode: 'friend';
        readonly friends?: boolean;
        readonly game?: typeof catalogue[number];
        readonly link: string;
    };

export function useLocalPath(other: TableSelection | undefined, setOther: (selection: TableSelection) => void) {
    const [entry, publish] = useState<LocalEntry>({ screen: 'library' });
    const [navigation] = useState(() => new LocalNavigation(window, publish));
    const [selection, select] = useState<Extract<TableSelection, { mode: 'setup'; }>>();
    const scroll = useRef(0);
    const active = !other;
    useLayoutEffect(() => active ? navigation.listen() : undefined, [active, navigation]);
    useLayoutEffect(() => {
        if (active && entry.screen === 'library' && selection) {
            document.getElementById(selection.game.id)?.focus({ preventScroll: true });
            window.scrollTo(0, scroll.current);
        }
    }, [entry.screen, active, selection]);
    function setCurrent(next: TableSelection) {
        if (next.mode === 'setup') {
            scroll.current = window.scrollY;
            select(next);
            navigation.choose();
        }
        else {
            if (navigation.screen !== 'library') {
                navigation.library();
            }
            setOther(next);
        }
    }
    const current = other ?? (entry.screen === 'library' ? undefined : selection);
    return { current, setCurrent, navigation: active && current ? navigation : undefined };
}

export function LeaveDialog({ navigation }: { readonly navigation: LocalNavigation; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const element = dialog.current;
        element?.showModal();
        return () => element?.close();
    }, []);
    return (
        <dialog
            ref={dialog}
            aria-labelledby="leave-prompt"
            onCancel={(event) => {
                event.preventDefault();
                navigation.back();
            }}
        >
            <h2 id="leave-prompt">Leave this game? Your moves will be lost.</h2>
            <button className="primary" onClick={navigation.back}>Stay</button>
            <button onClick={navigation.leave}>Leave</button>
        </dialog>
    );
}
