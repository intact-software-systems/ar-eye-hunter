import { useEffect, useRef } from 'react';
import { useWorkspaceLayout } from './device-settings.tsx';
import type { WorkspacePins } from './workspace-layout.ts';

interface Props<Mode extends keyof WorkspacePins> {
    readonly mode: Mode;
    readonly choose: (tool: WorkspacePins[Mode][number]) => void;
    readonly active?: (tool: WorkspacePins[Mode][number]) => boolean;
    readonly disabled?: (tool: WorkspacePins[Mode][number]) => boolean;
}
export function PinnedTools<Mode extends keyof WorkspacePins>({ mode, choose, active, disabled }: Props<Mode>) {
    const layout = useWorkspaceLayout();
    const bar = useRef<HTMLDivElement>(null);
    const pins = layout.pins[mode];
    const contacts = useRef(new Set<number>());
    useEffect(() => {
        if (!layout.advanced) {
            return;
        }
        const active = contacts.current;
        const events = new AbortController();
        const options = { signal: events.signal, capture: true };
        window.addEventListener('pointerdown', (event) => {
            if (event.target instanceof HTMLCanvasElement) {
                active.add(event.pointerId);
            }
        }, options);
        const release = (event: PointerEvent) => active.delete(event.pointerId);
        window.addEventListener('pointerup', release, options);
        window.addEventListener('pointercancel', release, options);
        window.addEventListener('blur', () => active.clear(), { signal: events.signal });
        return () => {
            events.abort();
            active.clear();
        };
    }, [layout.advanced]);
    useEffect(() => {
        if (!layout.advanced) {
            return;
        }
        function shortcut(event: KeyboardEvent) {
            if (
                event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.metaKey ||
                event.altKey || event.shiftKey || !['1', '2', '3'].includes(event.key) ||
                contacts.current.size || document.querySelector('dialog[open]') || !bar.current?.offsetHeight
            ) {
                return;
            }
            if (
                event.target instanceof HTMLElement && event.target.closest('input,select,textarea,[contenteditable]')
            ) {
                return;
            }
            const pin = pins[Number(event.key) - 1];
            if (disabled?.(pin)) {
                return;
            }
            event.preventDefault();
            choose(pin);
        }
        window.addEventListener('keydown', shortcut);
        return () => window.removeEventListener('keydown', shortcut);
    }, [layout.advanced, pins, choose, disabled]);
    if (!layout.advanced) {
        return null;
    }
    return (
        <div className="pinned-tools" ref={bar} role="group" aria-label="Pinned tools">
            {pins.map((pin, i) => (
                <button
                    key={pin}
                    aria-keyshortcuts={String(i + 1)}
                    aria-label={'Shortcut ' + (i + 1) + ' ' + pin}
                    aria-pressed={active?.(pin)}
                    disabled={disabled?.(pin)}
                    onClick={() => {
                        if (!contacts.current.size) {
                            choose(pin);
                        }
                    }}
                >
                    <span>{i + 1}</span>
                    {pin}
                </button>
            ))}
        </div>
    );
}
