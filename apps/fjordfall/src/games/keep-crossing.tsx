import { useRef, useState } from 'react';

import { projectName, type FjordWorld } from '../world/fjord-world.ts';
import { canSwitchWorld, portalLabel } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { adventureFor } from './create-adventure.ts';
import { challengeName } from './creative/challenge.ts';
import {
    proposedCrossing,
    repairedVillage,
    timberCrossing
} from './kept-crossing.ts';
import { storyHarbour } from './story/story-harbour.ts';

interface Proposal {
    readonly home: FjordWorld;
    readonly span: ReturnType<typeof proposedCrossing>;
}

export async function keepCrossing(studio: Studio, proposal?: Proposal, port = false) {
    const view = studio.snapshot();
    const light = port && adventureFor(view.world) === 'The Lost Lighthouse'
        ? view.world.objects.find((item) => item.id === 'lighthouse')
        : undefined;
    if (studio.room || !canSwitchWorld(view) || (!light && challengeName(view.world) !== 'The Broken Bridge')) {
        return;
    }
    const village = proposal
        ? undefined
        : port
        ? storyHarbour(studio.nextId(), light)
        : repairedVillage(studio.nextId());
    const target = village ? { ...village, name: projectName(village.name, view.worlds) } : proposal?.home.id;
    if (!target) {
        return;
    }
    await studio.files.switchWorld(target);
    const { world, draftNotice, editing } = studio.snapshot();
    if (studio.room || world.id !== (village?.id ?? proposal?.home.id) || draftNotice) {
        return;
    }
    // Build restores placements parked while another tab was active.
    if (!editing) {
        studio.mode('Build');
    }
    if (editing || studio.snapshot().pending) {
        studio.message('Finish your placement or edit first.' + (proposal ? ' No bridge was added.' : ''));
        return;
    }
    if (proposal?.span) {
        const next = challengeName(world) ? undefined : timberCrossing(world, proposal.span);
        if (!next) {
            studio.message('The banks changed. No bridge was added.');
        }
        else if (studio.commit(next)) {
            studio.message('Wooden bridge added. Use Undo to take it back.');
        }
    }
}

export function KeepCrossing({ studio }: { studio: Studio; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [choice, choose] = useState<Proposal>();
    const view = studio.snapshot();
    if (adventureFor(view.world) === 'The Lost Lighthouse') {
        return (
            <button
                aria-label="Keep lighthouse in Story Harbour"
                disabled={!canSwitchWorld(view)}
                onClick={() => void keepCrossing(studio, undefined, true)}
            >
                Keep lighthouse
            </button>
        );
    }
    const homes = view.worlds.filter((world) => world.terrain && !world.game && !challengeName(world));

    return (
        <>
            <button onClick={() => dialog.current?.showModal()}>Keep crossing</button>
            <dialog ref={dialog} className="keep-crossing" aria-label="Keep crossing">
                <div className="row">
                    <strong>Keep crossing</strong>
                    <button onClick={() => dialog.current?.close()}>Close</button>
                </div>
                <p>
                    Build your first house beside the gold arch in a new village. Your adventure stays ready to replay.
                </p>
                <button disabled={!canSwitchWorld(view)} onClick={() => void keepCrossing(studio)}>
                    Create Bridge Village
                </button>
                <button disabled={!canSwitchWorld(view)} onClick={() => void keepCrossing(studio, undefined, true)}>
                    Create Story Harbour
                </button>
                <p>Light the lighthouse to send the mail boat. Use the gold lever to lift the bridge.</p>
                <CrossingDestination {...{ studio, homes, choice, choose, view }} />
            </dialog>
        </>
    );
}

interface DestinationProps {
    readonly studio: Studio;
    readonly homes: FjordWorld[];
    readonly choice: Proposal | undefined;
    readonly choose: (choice: Proposal) => void;
    readonly view: ReturnType<Studio['snapshot']>;
}
function CrossingDestination({ view, studio, homes, choice, choose }: DestinationProps) {
    const span = choice?.span;
    return (
        <>
            {homes.length > 0 && (
                <>
                    <p>Or pick a landscape to look for a gap near the centre.</p>
                    {homes.map((home) => (
                        <button
                            key={home.id}
                            aria-pressed={home === choice?.home}
                            onClick={() => choose({ home, span: proposedCrossing(home) })}
                        >
                            {portalLabel(home, view.worlds)}
                        </button>
                    ))}
                    {choice && (span
                        ? (
                            <>
                                <p>
                                    Wooden deck from ({Math.floor(span.start.x)},{' '}
                                    {Math.floor(span.start.z)}) to ({Math.floor(span.end.x)},{' '}
                                    {Math.floor(span.end.z)}). You can Undo in Build.
                                </p>
                                <button
                                    className="primary"
                                    disabled={!canSwitchWorld(view)}
                                    onClick={() => void keepCrossing(studio, choice)}
                                >
                                    Build in {choice.home.name}
                                </button>
                            </>
                        )
                        : <p role="status">No clear gap nearby. Try another landscape.</p>)}
                </>
            )}
        </>
    );
}
