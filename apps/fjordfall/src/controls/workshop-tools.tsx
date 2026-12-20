import { Hammer } from 'lucide-react';
import { useContext, useMemo } from 'react';

import { AbilityEditor } from '../abilities/ability-editor.tsx';
import { LifeTools } from '../abilities/life-tools.tsx';
import { proposeGait, proposeTravel } from '../abilities/travel/travel-design.ts';
import { TravelParts } from '../abilities/travel/travel-workshop.tsx';
import { Depth } from '../drawing/depth.tsx';
import { Swatches } from '../drawing/drawing-tools.tsx';
import { EditFace } from '../drawing/face/face-workshop.tsx';
import { ChallengeGoalContext, placementLabel } from '../drawing/guide/challenge-hints.tsx';
import { isLittleFjordVillage } from '../games/village/little-fjord-village.ts';
import { ProjectionEditor } from '../layers/projection/projection-editor.tsx';
import { FinishDrawing } from '../materials/finishes/finish-drawing.tsx';
import { MagicPaint } from '../materials/magic-paint.tsx';
import { PatternStudio } from '../materials/patterns/pattern-studio.tsx';
import { SurfaceEditor } from '../materials/surface-editor.tsx';
import { DraftAudience } from '../multiplayer/edit-creation.tsx';
import { AnimateEditor } from '../parts/animation/animate-editor.tsx';
import { Combine } from '../parts/assembly/combine.tsx';
import { FindPairs } from '../parts/pairs/find-pairs.tsx';
import { PartEditor } from '../parts/part-editor.tsx';
import { SwimWorkshop } from '../swimming/workshop/swim-workshop.tsx';
import { BrushTools, localSculptName } from '../world/build/brush-tools.tsx';
import { PhysicalProperties } from '../world/build/physical-properties.tsx';
import { withPlacement } from '../world/history/build-workspace.ts';
import { WorkshopDestination } from '../world/launch/workshop-destination.tsx';
import { revisionSurface } from '../world/placement/place-revision.ts';
import { findSpot } from '../world/release/find-spot.ts';
import { canTryRoundBody } from '../world/studio/outline-preview.ts';
import { DrawInSpace } from './profiles/draw-in-space.tsx';
import { FamilyPicker } from './profiles/family-picker.tsx';
import { ProfileEditor } from './profiles/profile-editor.tsx';
import { ShapeHandle } from './profiles/shape-handle.tsx';
import { Reshape } from './reshape.tsx';
import type { Panel, WorkshopProps } from './workshop-panel.tsx';

interface ToolsProps extends WorkshopProps {
    readonly active: Panel;
    readonly finishKept: () => void;
    readonly choose: (panel: Panel) => void;
}

function TryMotion({ studio, item, audio }: Pick<WorkshopProps, 'studio' | 'item' | 'audio'>) {
    const current = studio.snapshot();
    const blocked = !!(current.busy || current.pending || current.revision || current.partTool?.gesture);
    function start(role: string) {
        const view = studio.snapshot();
        if (
            studio.room || view.mode !== 'Create' || view.draft !== item || view.busy || view.pending ||
            view.revision || view.partTool?.gesture
        ) {
            return;
        }
        const travel = role === 'Fly' ? 'Fly' : 'Drive';
        const model = role === 'Walk' ? proposeGait(view.world, item, 'Walk') : proposeTravel(view.world, item, travel);
        if (typeof model === 'string') {
            studio.message(model);
            return;
        }
        audio.unlock();
        studio.tryObject(model, travel);
        if (studio.snapshot().testing?.candidate === model) {
            studio.shapeTrial = { world: view.world.id, draft: item.id };
        }
    }
    return (
        <label>
            Try motion
            <select disabled={blocked} aria-label="Try motion" value="" onChange={(event) => start(event.target.value)}>
                <option disabled value="">Choose a test</option>
                <option>Walk</option>
                <option>Fly</option>
                <option>Drive</option>
            </select>
        </label>
    );
}

function ShapeTools({ studio, item, audio, children, choose }: Omit<ToolsProps, 'active' | 'finishKept'>) {
    const { draftSource } = studio.snapshot();
    const focus = { studio, item };
    const round = useMemo(() => !studio.room && !!draftSource && canTryRoundBody(item, draftSource), [
        studio.room,
        item,
        draftSource
    ]);
    return (
        <>
            {round && (
                <div className="model-views">
                    <button onClick={() => studio.outline('try shapes')}>Try shapes</button>
                    <button onClick={() => studio.outline('polish')}>Polish 3D</button>
                </div>
            )}
            <div className="shape-actions" role="group" aria-label="Shape by hand">
                {!studio.room && <ShapeHandle {...focus} />}
                {!studio.room && <Reshape {...focus} start="Stretch" />}
                <button onClick={() => choose('Sculpt')}>
                    <Hammer />Sculpt
                </button>
            </div>
            <Depth
                round={round}
                {...focus}
                advanced={
                    <>
                        {children}
                        <PhysicalProperties {...focus} />
                    </>
                }
            >
                <div className="model-views" role="group" aria-label="Explore shapes and views">
                    {!studio.room && <button onClick={() => studio.outline('open')}>Preview shape</button>}
                    {round && <FamilyPicker {...focus} />}
                    {!studio.room && <ProfileEditor {...focus} />}
                    {!studio.room && <DrawInSpace {...focus} />}
                    <ProjectionEditor {...focus} />
                </div>
                {!studio.room && <TryMotion {...focus} audio={audio} />}
            </Depth>
        </>
    );
}

export function WorkshopTools({ studio, item, audio, active, children, choose, finishKept }: ToolsProps) {
    const { editing } = studio.snapshot();
    const focus = { studio, item };
    switch (active) {
        case 'Shape':
            return <ShapeTools studio={studio} item={item} audio={audio} choose={choose}>{children}</ShapeTools>;
        case 'Paint':
        case 'Sculpt':
            return <StrokeTools {...focus} finishKept={finishKept} />;
        case 'Parts':
            return (
                <>
                    {!studio.room && (
                        <div className="add-parts" role="group" aria-label="Add parts">
                            <Combine {...focus} />
                            <TravelParts {...focus} />
                            <FindPairs {...focus} />
                        </div>
                    )}
                    {editing && studio.room && !studio.room.host && studio.room.leases.token(editing.id) && (
                        <Combine {...focus} />
                    )}
                    {editing && !studio.room && <EditFace studio={studio} source={item} />}
                    <PartEditor {...focus} />
                </>
            );
        case 'Abilities':
            return <AbilityEditor {...focus} audio={audio} />;
        case 'Animate':
            return <AnimateEditor {...focus} />;
        case 'Powers':
            return <LifeTools {...focus} audio={audio} choose={choose} />;
    }
}

export function WorkshopActions({ studio, item, audio, buildSpot }: WorkshopProps) {
    const { editing, world } = studio.snapshot();
    const room = studio.room;
    const destination = useMemo(() => {
        if (!editing || editing.group || room || world.game) {
            return;
        }
        return revisionSurface({ world, editing, pending: withPlacement(item, editing) });
    }, [editing, item, world, room]);
    return (
        <div className="workshop-actions">
            <DraftAudience studio={studio} />
            {editing
                ? (
                    <>
                        <button className="primary" onClick={() => studio.applyChanges()}>
                            {destination ? 'Choose ' + destination.toLowerCase() : 'Apply changes'}
                        </button>
                        <button onClick={() => studio.saveAsNew()}>Save as new</button>
                        <button onClick={() => studio.cancelEdit()}>Cancel</button>
                    </>
                )
                : <NewCreationActions audio={audio} studio={studio} item={item} buildSpot={buildSpot} />}
        </div>
    );
}

function NewCreationActions(
    { studio, item, buildSpot, audio }: Pick<WorkshopProps, 'audio' | 'studio' | 'item' | 'buildSpot'>
) {
    const goal = useContext(ChallengeGoalContext);
    function place() {
        studio.beginPlacement('new');
        if (
            buildSpot && !item.swim && !item.abilities?.enabled.includes('Float') &&
            studio.snapshot().pending?.id === item.id
        ) {
            studio.placeAt(buildSpot);
            // The first spot ahead of the workshop can overlap the doorstep.
            // Once the maker starts adjusting, leave the position entirely to them.
            const { world, pending, companions, invalid } = studio.snapshot();
            if (invalid && pending && !studio.room && isLittleFjordVillage(world)) {
                const land = findSpot(world, { pending, companions, gridSnap: studio.gridSnap }, 'Land');
                if (typeof land !== 'string') {
                    studio.preview(land);
                }
            }
        }
    }
    return (
        <>
            <button
                aria-current={goal === 'Place in world' ? 'step' : undefined}
                className="primary"
                onClick={place}
            >
                {placementLabel(studio, 'Place in world')}
            </button>
            {!studio.room && (
                <>
                    <WorkshopDestination studio={studio} item={item} />
                    <SwimWorkshop audio={audio} studio={studio} item={item} />
                </>
            )}
        </>
    );
}

function StrokeTools({ studio, item, finishKept }: Pick<ToolsProps, 'studio' | 'item' | 'finishKept'>) {
    const focus = { studio, item };
    const { tool } = studio.snapshot();
    return (
        <>
            <BrushTools studio={studio} />
            {tool === 'Add' && !localSculptName(studio.snapshot().brush.shape) && <Swatches studio={studio} />}
            {tool === 'Paint' && (
                <>
                    {!studio.room && <FinishDrawing {...focus} kept={finishKept} />}
                    {!studio.room && <MagicPaint {...focus} />}
                    <PatternStudio studio={studio} />
                    <SurfaceEditor {...focus} />
                </>
            )}

            <Depth {...focus} />
        </>
    );
}
