import {
    createContext,
    useContext,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode,
    type RefObject
} from 'react';

import { SELF } from '../../rules/object-rule.ts';
import { isAnimationAction } from '../../rules/rule-actions.ts';
import { targetLabel } from '../../rules/rule-sentence.ts';
import type { WorldObject } from '../fjord-world.ts';
import type { StudioView } from '../studio-view.ts';
import type { Studio } from '../studio.ts';
import './machine-connections.css';

interface Connection {
    readonly id: string;
    readonly source: WorldObject;
    readonly target: WorldObject;
    readonly part: string;
    readonly clip: string;
    readonly start: string;
    readonly end: string;
    readonly description: string;
    readonly response: string;
    readonly cargoArrival: boolean;
}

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
        <MachineTrace.Provider value={active && { links, active, choose, activeRow, testButton, marker, reveal, requestReveal }}>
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
                        {link.start && <>{link.start}<b>→</b></>}
                        {link.end}
                        <small>{link.response}</small>
                    </span>
                    {link === active && <span aria-hidden="true">✓</span>}
                </button>
            ))}
            {!studio.room && !studio.snapshot().world.game && active.cargoArrival && (
                <button ref={trace.testButton} className="primary" onClick={() => studio.tryObject(active.source, 'machine')}>Test machine</button>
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

function computeConnections(view: StudioView): Connection[] {
    const { mode, selected, world, multi, testing, target, pending, partTool } = view;
    const editingPart = partTool && (!partTool.animating || partTool.gesture || partTool.pose);
    if (mode !== 'Build' || !selected || multi || pending || target || testing || editingPart) {
        return [];
    }
    const links: Connection[] = [];
    for (const source of world.objects) {
        for (const rule of source.rules) {
            for (const [index, action] of rule.actions.entries()) {
                if (source.id !== selected && action.target !== selected) {
                    continue;
                }
                const receiver = action.target === SELF
                    ? source
                    : world.objects.find((item) => item.id === action.target);
                const part = isAnimationAction(action) ? receiver?.parts?.find((part) => part.id === action.name) : undefined;
                const flash = action.kind === 'Flash lights' && receiver !== source;
                if (!receiver || (!flash && !part?.clip)) {
                    continue;
                }
                const automaticBelt = source === receiver && rule.trigger === 'Cargo arrives' &&
                    action.kind === 'Switch on' && part?.whole && part.clip?.transport?.kind === 'Conveyor';
                const start = automaticBelt ? '' : 'Switch ' + targetLabel(SELF, source, world.objects);
                const effect = part?.clip ? part.name + ' · ' + part.clip.name : 'Flash lights';
                const end = automaticBelt
                    ? 'When cargo arrives, start the belt.'
                    : targetLabel(action.target, source, world.objects) + ' · ' + effect;
                links.push({
                    id: JSON.stringify([world.id, source.id, rule.id, index]),
                    source,
                    target: receiver,
                    part: part?.id ?? '',
                    clip: part?.clip?.name ?? 'Flash',
                    start,
                    end,
                    description: start ? start + ' to ' + end : end,
                    cargoArrival: rule.trigger === 'Cargo arrives',
                    response: automaticBelt ? receiver.name : rule.trigger + ' · ' + action.kind
                });
            }
        }
    }
    return links;
}
