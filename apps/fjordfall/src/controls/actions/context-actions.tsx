import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import { currentMovements } from '../../abilities/movement-power.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { ActionLabelEditor, useActionLabel } from '../build/action-label-editor.tsx';
import type { PlayerInput } from '../input/player-input.ts';
import { CreationChoice, type CreationChoiceProps } from './creation-choice.tsx';
import './context-actions.css';

export interface CreationContext {
    readonly item: WorldObject;
    readonly worldId: string;
    readonly editLabel: string;
    readonly play?: 'nearby' | { readonly label: string; readonly start: () => void; };
    readonly powers?: () => void;
    readonly place?: (kind: 'move' | 'copy') => void;
    readonly selection?: CreationChoiceProps;
    readonly shape?: () => void;
    readonly edit: () => void;
}
interface Props extends CreationContext {
    readonly input: PlayerInput;
    readonly prompt: string;
    readonly storageKey: string;
    readonly primary: (label: string) => ReactNode;
}
function useActionsTrigger(trigger: React.RefObject<HTMLButtonElement | null>) {
    useEffect(() => {
        function shortcut(event: KeyboardEvent) {
            if (
                event.code !== 'KeyX' || event.repeat || event.ctrlKey || event.metaKey || event.altKey ||
                document.querySelector('dialog[open]') ||
                event.target instanceof HTMLElement && event.target.matches('select,input,textarea')
            ) {
                return;
            }
            trigger.current?.click();
        }
        window.addEventListener('keydown', shortcut);
        return () => window.removeEventListener('keydown', shortcut);
    }, []);
}

function useActionDialog(props: Props) {
    const { input, prompt, selection, storageKey } = props;
    const { label, loading, setLabel, error } = useActionLabel(prompt ? storageKey : '');
    const [panel, show] = useState<'menu' | 'editor' | 'return'>('menu');
    const title = label ? label.icon + ' ' + label.name : prompt;
    const trigger = useRef<HTMLButtonElement>(null);
    const dialog = useRef<HTMLDialogElement>(null);
    useActionsTrigger(trigger);
    const items = selection?.items;
    useLayoutEffect(() => {
        if (items && !dialog.current?.open) {
            trigger.current?.click();
        }
    }, [items]);
    useLayoutEffect(() => () => {
        if (dialog.current?.open) {
            input.previewing = false;
        }
    }, [input]);
    function open() {
        input.clear();
        input.previewing = true;
        document.exitPointerLock?.();
        if (dialog.current) {
            dialog.current.returnValue = '';
            dialog.current.showModal();
        }
    }
    // The close event can arrive after the next key press, so held input ends here and not in finish.
    function dismiss(action: string) {
        input.clear();
        dialog.current?.close(action);
    }
    function finish(action: string) {
        show('menu');
        selection?.close();
        input.previewing = false;
        trigger.current?.focus();
        runCreationAction(props, action);
    }
    return { label, loading, setLabel, error, panel, show, title, trigger, dialog, open, dismiss, finish };
}

function runCreationAction({ item, input, edit, shape, play, place, powers }: Props, action: string) {
    if (action === 'primary') {
        input.press('KeyE');
        input.release('KeyE');
    }
    else if (action === 'guide') {
        input.navigation.target = { object: item.id, name: item.name, x: item.x, z: item.z };
    }
    else if (action === 'shape') {
        shape?.();
    }
    else if (action === 'move' || action === 'copy') {
        place?.(action);
    }
    else if (action === 'play' && play !== 'nearby') {
        play?.start();
    }
    else if (action === 'powers') {
        powers?.();
    }
    else if (action === 'edit') {
        edit();
    }
}

interface CreationActionsProps extends CreationContext {
    readonly prompt: string;
    readonly title: string;
    readonly close: (action: string) => void;
}
function CreationActions({ item, prompt, title, shape, play, powers, place, editLabel, close }: CreationActionsProps) {
    return (
        <>
            <strong>
                {item.name}
                <small>{currentMovements(item).join(' and ')}</small>
            </strong>
            <button onClick={() => close('')}>Close</button>
            {prompt
                ? <button className="primary" onClick={() => close('primary')}>{title}</button>
                : play === 'nearby'
                ? <span>You’re nearby</span>
                : play && <button className="primary" onClick={() => close('play')}>{play.label}</button>}
            {powers && <button onClick={() => close('powers')}>Powers</button>}
            <button onClick={() => close('edit')}>{editLabel}</button>
            {place && <button onClick={() => close('move')}>Move</button>}
            <button onClick={() => close('guide')}>Guide to creation</button>
            {place && <button onClick={() => close('copy')}>Make another</button>}
            {shape && <button onClick={() => close('shape')}>Shape</button>}
        </>
    );
}

export function ContextActions(props: Props) {
    const { label, loading, setLabel, error, panel, show, title, trigger, dialog, open, dismiss, finish } =
        useActionDialog(props);
    const { item, input, prompt, selection, primary, storageKey } = props;
    const choices = selection && selection.items.length > 1;
    return (
        <>
            <button aria-label={'Actions for ' + item.name} aria-keyshortcuts="X" ref={trigger} onClick={open}>
                <kbd>X</kbd>Actions
            </button>
            <dialog
                className="context-actions"
                ref={dialog}
                aria-label={choices ? 'Which creation?' : item.name + ' actions'}
                onCancel={() => input.clear()}
                onClose={(event) => finish(event.currentTarget.returnValue)}
            >
                {choices
                    ? <CreationChoice {...selection} close={() => dismiss('')} />
                    : panel === 'editor'
                    ? (
                        <ActionLabelEditor
                            original={prompt}
                            storageKey={storageKey}
                            label={label}
                            back={() => show('return')}
                            done={(value) => {
                                setLabel(value);
                                dismiss('');
                            }}
                        />
                    )
                    : (
                        <>
                            <CreationActions
                                {...props}
                                title={title}
                                close={dismiss}
                            />
                            {error
                                ? <span role="alert">{error}</span>
                                : prompt && (
                                    <button
                                        autoFocus={panel === 'return'}
                                        disabled={loading}
                                        onClick={() => show('editor')}
                                    >
                                        Customise action
                                    </button>
                                )}
                        </>
                    )}
            </dialog>
            {title && primary(title)}
        </>
    );
}
