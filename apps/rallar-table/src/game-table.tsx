import {
    useContext,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import { SaveTable } from './install/save-table.tsx';
import { useRecordGame } from './library/use-record-game.ts';
import { LocalPath } from './local/local-navigation.ts';
import { toResultLabel, type Match, type TurnState } from './table-match.ts';

export interface GameTableProps {
    readonly gameId: string;
    readonly title: string;
    readonly match: Match<TurnState<number>>;
    readonly seat: number;
    readonly players: readonly string[];
    readonly board: ReactNode;
    readonly status: string;
    readonly controls?: ReactNode;
    readonly onLeave: () => void;
    readonly onResign: () => void;
    readonly onRematch: () => void;
    readonly pending?: boolean;
}

export function GameTable(props: GameTableProps) {
    useRecordGame(props);
    const result = props.match.result;
    const status = result ? toResultLabel(result, props.seat) : props.status;
    return <TableSurface {...props} status={status} />;
}

export function TableSurface(props: GameTableProps) {
    const { match, seat, players, status } = props;
    const result = match.result;
    const lastMove = match.history.at(-1);
    return (
        <main className="table" data-game={props.gameId}>
            <section className="play">{props.board}</section>
            <aside>
                <div className="table-head">
                    <h1>{props.title}</h1>
                    <button className="link" onClick={props.onLeave} aria-label="Game library">← Library</button>
                </div>
                <div className="players">
                    {players.map((_, i) => (seat + i + 1) % players.length).map((index) => (
                        <div key={index} className={index === match.position.side && !result ? 'active' : ''}>
                            <i className={'piece colour' + index} />
                            {players[index]}
                        </div>
                    ))}
                </div>
                <div role="status">
                    <strong>{status}</strong>
                    {result && <p>{result.reason}</p>}
                    {lastMove && <p>Last move: {lastMove}</p>}
                </div>
                {props.controls}
                <History match={match} />
                <MatchActions
                    key={seat}
                    match={match}
                    pending={props.pending}
                    onRematch={props.onRematch}
                    onResign={props.onResign}
                />
            </aside>
        </main>
    );
}

export function History({ match }: Pick<GameTableProps, 'match'>) {
    const moves = useRef<HTMLOListElement>(null);
    useLayoutEffect(() => {
        const list = moves.current;
        if (list) {
            list.scrollTop = list.scrollHeight;
        }
    }, [match.history.length]);

    return (
        <div className="history">
            <h2>Moves</h2>
            {match.history.length
                ? (
                    <ol ref={moves} aria-label="Moves">
                        {match.history.map((move, index) => <li key={index}>{move}</li>)}
                    </ol>
                )
                : <p>No moves yet</p>}
        </div>
    );
}

export function MatchActions(props: Pick<GameTableProps, 'match' | 'pending' | 'onRematch' | 'onResign'>) {
    return (
        <div className="actions">
            {props.match.result
                ? <FinishedActions pending={props.pending} onRematch={props.onRematch} />
                : <ResignControl pending={props.pending} onResign={props.onResign} />}
        </div>
    );
}

export function ResignControl({ pending, onResign }: Pick<GameTableProps, 'pending' | 'onResign'>) {
    const navigation = useContext(LocalPath);
    const local = navigation?.screen === 'playing';
    const [asking, setAsking] = useState(false);
    const confirm = local ? navigation.overlay === 'resign' : asking;
    const opener = useRef<HTMLButtonElement>(null);
    const wasAsking = useRef(false);
    const accepted = useRef(false);
    useLayoutEffect(() => {
        if (wasAsking.current && !confirm) {
            opener.current?.focus();
            if (accepted.current) {
                accepted.current = false;
                onResign();
            }
        }
        wasAsking.current = confirm;
    }, [confirm, onResign]);
    function dismiss() {
        if (local) {
            navigation.back();
        }
        else {
            setAsking(false);
        }
    }
    if (!confirm) {
        return (
            <button
                ref={opener}
                disabled={pending}
                onClick={() => local ? navigation.show('resign') : setAsking(true)}
            >
                Resign
            </button>
        );
    }
    return (
        <ResignConfirmation
            pending={pending}
            modal={local}
            onCancel={dismiss}
            onConfirm={() => {
                accepted.current = true;
                dismiss();
            }}
        />
    );
}

interface ResignConfirmationProps {
    readonly pending: boolean | undefined;
    readonly modal: boolean;
    onCancel(): void;
    onConfirm(): void;
}

function ResignConfirmation({ pending, modal, onCancel, onConfirm }: ResignConfirmationProps) {
    const choices = (
        <>
            <button onClick={onCancel}>Cancel</button>
            <button disabled={pending} onClick={onConfirm}>Confirm resignation</button>
        </>
    );
    if (!modal) {
        return choices;
    }
    return (
        <dialog
            ref={showResignation}
            aria-labelledby="resign-prompt"
            onCancel={(event) => {
                event.preventDefault();
                onCancel();
            }}
        >
            <h2 id="resign-prompt">Resign this game?</h2>
            {choices}
        </dialog>
    );
}

function FinishedActions({ pending, onRematch }: Pick<GameTableProps, 'pending' | 'onRematch'>) {
    return (
        <>
            <button className="primary" disabled={pending} onClick={onRematch}>Rematch</button>
            <SaveTable />
        </>
    );
}

function showResignation(dialog: HTMLDialogElement | null) {
    dialog?.showModal();
    return () => dialog?.close();
}
