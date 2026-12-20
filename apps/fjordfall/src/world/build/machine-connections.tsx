import {
    createContext,
    useContext,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode,
    type RefObject
} from 'react';

import { targetLabel } from '../../rules/rule-sentence.ts';
import type { WorldObject } from '../fjord-world.ts';
import type { StudioView } from '../studio-view.ts';
import type { Studio } from '../studio.ts';

import './machine-connections.css';
import { computeConnections, type Connection } from './compute-connections.ts';

interface Trace {
    readonly links: readonly Connection[];
    readonly active: Connection;
    readonly choose: (id: string) => void;
    readonly marker: (item: WorldObject) => void;
    readonly testButton: RefObject<HTMLButtonElement | null>;
    readonly activeRow: RefObject<HTMLButtonElement | null>;
    readonly reveal: boolean;
    readonly requestReveal: (reveal: boolean) => void;
}

export const MachineTrace = createContext<Trace | undefined>(undefined);

interface MachineSelectionProps {
    readonly view: StudioView;
    readonly studio: Studio;
    readonly children: ReactNode;
}

export function MachineSelection({ view, studio, children }: MachineSelectionProps) {
    const [choice, choose] = useState('');
    const [reveal, requestReveal] = useState(false);
    const activeRow = useRef<HTMLButtonElement>(null);
    const testButton = useRef<HTMLButtonElement>(null);
    const testing = view.testing?.label === 'machine';
    const wasTesting = useRef(false);
    useLayoutEffect(() => {
        if (wasTesting.current && !testing) {
            testButton.current?.focus();
        }
        wasTesting.current = testing;
    }, [testing]);
    const links = computeConnections(view);
    const active = links.find((link) => link.id === choice) ?? links[0];
    function marker(item: WorldObject) {
        choose(active.id);
        if (item.id !== view.selected) {
            studio.select(item.id);
        }
        requestReveal(true);
    }
    return (
        <MachineTrace.Provider
            value={active && { links, active, choose, activeRow, testButton, marker, reveal, requestReveal }}
        >
            {children}
        </MachineTrace.Provider>
    );
}

export function MachineConnections({ studio }: { readonly studio: Studio; }) {
    const trace = useContext(MachineTrace);
    if (!trace) {
        return null;
    }
    const { links, active, activeRow, choose } = trace;
    const outgoing = active.source === studio.selection;
    const other = outgoing ? active.target : active.source;
    return (
        <div className="machine-connections" role="group" aria-label="Machine connections">
            {links.map((link) => (
                <button
                    key={link.id}
                    ref={link === active ? activeRow : undefined}
                    aria-label={link.description}
                    aria-pressed={link === active}
                    onClick={() => choose(link.id)}
                >
                    <span>
                        {link.start && (
                            <>
                                {link.start}
                                <b>→</b>
                            </>
                        )}
                        {link.end}
                        <small>{link.response}</small>
                    </span>
                    {link === active && <span aria-hidden="true">✓</span>}
                </button>
            ))}
            {!studio.room && !studio.snapshot().world.game && active.cargoArrival && (
                <button
                    ref={trace.testButton}
                    className="primary"
                    onClick={() => studio.tryObject(active.source, 'machine')}
                >
                    Test machine
                </button>
            )}
            {active.source !== active.target && (
                <button
                    onClick={() => {
                        choose(active.id);
                        studio.select(other.id);
                    }}
                >
                    Select {targetLabel(other.id, other, studio.snapshot().world.objects)}
                </button>
            )}
        </div>
    );
}
