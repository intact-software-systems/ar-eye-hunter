import {
    Box,
    Boxes,
    FlaskConical,
    Pencil,
    Redo2,
    Undo2
} from 'lucide-react';
import { useRef, type MouseEvent } from 'react';

import { FieldGuide } from '../../drawing/guide/field-guide.tsx';
import type { useChallenge } from '../../drawing/guide/use-challenge.ts';
import { LibraryMenu } from '../../library/library-menu.tsx';
import { QuickMessages } from '../../multiplayer/quick-messages.tsx';
import { canSwitchWorld } from '../../world/studio-view.ts';
import type { Studio } from '../../world/studio.ts';
import { canSwitchMode } from '../../world/studio/creation-mode.ts';
import { ObjectCommands } from '../build/object-commands.tsx';
import type { SoundBank } from '../sound-bank.ts';
import { EnterWorld } from './enter-world.tsx';
import { HomeButton } from './home-button.tsx';
import { ResumePaper } from './resume-paper.tsx';
import { SaveState } from './save-state.tsx';
import { useCreationBack } from './use-creation-back.ts';

interface StudioHeaderProps {
    readonly resume: boolean;
    readonly home: () => void;
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly challengeState: ReturnType<typeof useChallenge>;
}

export function StudioHeader({ studio, audio, challengeState, home, resume }: StudioHeaderProps) {
    const menu = useRef<HTMLDialogElement>(null);
    const { mode, draft, pending, placement, world } = studio.snapshot();
    const workshop = mode === 'Create' && draft;
    const { back, toDraft } = useCreationBack(studio, home);
    const placing = mode === 'Build' && pending;
    const previous = !studio.room && mode !== 'Draw' &&
        (
            <button className="creation-back" aria-label={toDraft ? undefined : 'Back one stage'} onClick={back}>
                Back{toDraft && <span>{' to draft'}</span>}
            </button>
        );

    function tryDraft() {
        if (workshop) {
            audio.unlock();
            studio.tryObject(workshop, 'creation');
        }
    }

    return (
        <header onSubmitCapture={() => audio.unlock()}>
            <div className="studio-bar">
                <HomeButton studio={studio} home={home} />
                {(placing || workshop) && previous}
                <LibraryMenu home={home} studio={studio} menu={menu} />
                {placing
                    ? (
                        <div className="placement-world">
                            <strong>{!studio.room && placement === 'move' ? 'Move' : 'Place'} {placing.name}</strong>
                            <small>{world.name}</small>
                        </div>
                    )
                    : <History studio={studio} />}
                {workshop && <ObjectCommands studio={studio} item={workshop} />}
                <SaveState studio={studio} showWorlds={() => showWorlds(menu.current, studio)} />
                {!placing && <EnterWorld studio={studio} audio={audio} entry={resume ? 'Resume' : 'Play'} />}
            </div>
            <nav>
                {!placing && !workshop && previous}
                <ModeTabs studio={studio} />
                <FieldGuide studio={studio} challengeState={challengeState} />
                {workshop && (
                    <button
                        className="try-draft"
                        aria-label="Test only"
                        onClick={tryDraft}
                        title="Try without changing the world"
                    >
                        <FlaskConical aria-hidden="true" />
                        <span>Test only</span>
                    </button>
                )}
                {studio.room && !studio.room.offline && <QuickMessages room={studio.room} drawing={mode === 'Draw'} />}
            </nav>
        </header>
    );
}

function ModeTabs({ studio }: { readonly studio: Studio; }) {
    const view = studio.snapshot();
    const { mode, editing } = view;
    const disabled = !canSwitchMode(view);
    const soloPaper = mode === 'Draw' && !studio.room && !editing;
    return (
        <>
            {!soloPaper && (
                <button
                    disabled={disabled}
                    aria-pressed={mode === 'Draw'}
                    aria-description="Return to the current drawing"
                    title="Return to the current drawing"
                    onClick={() => studio.mode('Draw')}
                >
                    <Pencil />Draw
                </button>
            )}
            <PaperSwitch studio={studio} />
            {soloPaper ? <PaperActions studio={studio} /> : (
                <button
                    className="create-tab"
                    disabled={disabled}
                    aria-pressed={mode === 'Create'}
                    onClick={() => studio.mode('Create')}
                >
                    <Boxes />
                    <span>Create 3D</span>
                </button>
            )}
            <button disabled={disabled} aria-pressed={mode === 'Build'} onClick={() => studio.mode('Build')}>
                <Box />Build
            </button>
        </>
    );
}

function showWorlds(dialog: HTMLDialogElement | null, studio: Studio) {
    dialog?.showModal();
    if (!studio.room) {
        const library = dialog?.querySelector<HTMLDetailsElement>('details.library');
        if (library) {
            library.open = true;
            library.querySelector('summary')?.focus();
            library.scrollIntoView({ block: 'start' });
        }
        return;
    }
    const review = dialog?.querySelector<HTMLElement>('[data-workshop-review]');
    review?.focus({ preventScroll: true });
    review?.scrollIntoView({ block: 'center' });
}

export function PaperSwitch({ studio }: { readonly studio: Studio; }) {
    const view = studio.snapshot();
    if (studio.room || view.world.game) {
        return null;
    }
    if (view.mode === 'Draw') {
        return <ResumePaper studio={studio} />;
    }
    if (view.mode !== 'Build') {
        return null;
    }
    return (
        <button
            className="another-drawing"
            disabled={!canSwitchWorld(view)}
            onClick={() => void studio.freshPaper()}
        >
            Draw another
        </button>
    );
}

function PaperActions({ studio }: { readonly studio: Studio; }) {
    // With changed paper Place stops at the same revision choice as Make 3D.
    if (studio.snapshot().draft && !studio.draftMatchesDrawing) {
        return <button className="paper-action" onClick={() => studio.mode('Create')}>Resume 3D</button>;
    }

    return (
        <button
            className="paper-action paper-shortcut"
            aria-label="Place drawing"
            onClick={() => studio.beginPlacement('new')}
        >
            Place
        </button>
    );
}

function History({ studio }: { readonly studio: Studio; }) {
    const { pending } = studio.snapshot();
    function step(event: MouseEvent<HTMLButtonElement>, redo: boolean) {
        const button = event.currentTarget;
        studio.history(redo);
        if (event.detail === 0) {
            requestAnimationFrame(() => {
                if (
                    button.disabled && (document.activeElement === button || document.activeElement === document.body)
                ) {
                    button.parentElement?.querySelector<HTMLButtonElement>('button:enabled')?.focus();
                }
            });
        }
    }

    return (
        <div
            className="row history"
            onKeyDown={(event) => {
                if (event.key === 'Enter' && event.repeat) {
                    event.preventDefault();
                }
            }}
        >
            <button
                disabled={!studio.canUndo || !!pending}
                aria-label="Undo"
                onClick={(event) => step(event, false)}
            >
                <Undo2 />
            </button>
            <button
                disabled={!studio.canRedo || !!pending}
                aria-label="Redo"
                onClick={(event) => step(event, true)}
            >
                <Redo2 />
            </button>
        </div>
    );
}
