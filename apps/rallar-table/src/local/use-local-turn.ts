import {
    useCallback,
    useLayoutEffect,
    useState
} from 'react';

import type { PartyGame } from '../party/party-game.ts';
import {
    createMatch,
    playTurn,
    resign,
    type Match,
    type TableRules,
    type TurnState
} from '../table-match.ts';
import { resolveHandover, type Layout } from './handover.ts';
import type { LocalNavigation } from './local-navigation.ts';
import { isPrivateGame, usePrivateCover } from './private-turn.ts';

export interface LayoutOptions {
    readonly layout: Layout;
    readonly rotate: boolean;
}

export interface LocalSetup extends LayoutOptions {
    readonly names: readonly string[];
}

export interface LocalTurn<P extends TurnState<number>> {
    readonly match: Match<P>;
    readonly previous: number | undefined;
}

interface LocalTurnOptions<P extends TurnState<number>, A> {
    readonly definition: Pick<PartyGame<P, A, TurnState<number>>, 'id' | 'rules'>;
    readonly navigation: LocalNavigation;
    readonly setup: LocalSetup;
    readonly round: number;
    change(options: LayoutOptions): void;
}

export function useLocalTurn<P extends TurnState<number>, A>(props: LocalTurnOptions<P, A>) {
    const { definition, round, setup, navigation } = props;
    const [rules] = useState(() => definition.rules(setup.names.length));
    const [turn, setTurn] = useState<LocalTurn<P>>(() => ({
        match: createMatch(rules, String(round)),
        previous: undefined
    }));

    const { match, previous } = turn;
    const { result, position } = match;
    const privateTurn = isPrivateGame(definition.id);
    const overlay = navigation.overlay;
    const cover = useCallback(() => setTurn((current) => ({ ...current, previous: undefined })), []);
    usePrivateCover(privateTurn && !result, cover);
    useLayoutEffect(() => {
        if (privateTurn && overlay) {
            cover();
        }
    }, [privateTurn, overlay, cover]);
    const waiting =
        resolveHandover({ layout: setup.layout, previous, next: position.side, privateTurn, result }) === 'ready' ||
        (privateTurn && !!overlay);
    useLayoutEffect(() => {
        if (result && navigation.screen === 'playing') {
            navigation.finish();
        }
    }, [result, navigation]);

    function change(options: LayoutOptions) {
        if (privateTurn && options.layout !== setup.layout) {
            cover();
        }
        props.change(options);
    }
    return {
        turn,
        waiting,
        privateTurn,
        change,
        play: (action: A) =>
            setTurn((current) => current === turn && !waiting ? advanceTurn(rules, turn, action) : current),
        ready: () => setTurn((current) => current === turn ? { match, previous: position.side } : current),
        resignTurn: () =>
            setTurn((current) =>
                current === turn ? { ...turn, match: resign(match, position.side, setup.names) } : current
            )
    };
}

function advanceTurn<P extends TurnState<number>, A>(
    rules: TableRules<P, A>,
    turn: LocalTurn<P>,
    action: A
): LocalTurn<P> {
    const { id, revision, position } = turn.match;
    const match = playTurn(rules, turn.match, { id, revision, seat: position.side, action });
    return match === turn.match ? turn : { match, previous: position.side };
}
