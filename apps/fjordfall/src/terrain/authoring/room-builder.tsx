import { useState } from 'react';

import type { Studio } from '../../world/studio.ts';
import { defaultRoom, roomPlan, roomStyles, type Room } from './room-plan.ts';
import { TerrainChoice } from './terrain-choice.tsx';

const colours = {
    Wood: '#ba7240',
    Rock: '#7d7979',
    Leaves: '#569759',
    Snow: '#feefdb',
    Sand: '#ebbf69',
    Air: '#152e40',
    Grass: '#8cc263',
    Water: '#6ebbd7',
    Road: '#645e55'
};
export function RoomBuilder({ studio }: { readonly studio: Studio; }) {
    const { world, terrainTool } = studio.snapshot();
    const [room, set] = useState(defaultRoom);
    const [open, toggle] = useState(false);
    if (!terrainTool) {
        return null;
    }
    if (!open) {
        return <button onClick={() => toggle(true)}>Make enterable</button>;
    }
    const { center } = terrainTool;
    const plan = roomPlan(world, center, room);
    return (
        <section aria-label="House plot">
            <h2>Draw a house</h2>
            <small>
                Tap the map for the front wall. The room extends 6 m away from you toward −Z. Pick a flat plot.
            </small>
            <Front {...{ world, plan, room, set }} />
            <Dimensions {...{ room, set, world, plan }} />
            <Features {...{ room, set, world, plan }} />
            <small>{plan.issue || (room.width === 12 ? '5' : '3') + ' m headroom · open skylight'}</small>
            <div className="row">
                <button onClick={() => toggle(false)}>Cancel house</button>
                <button
                    className="primary"
                    disabled={!!plan.issue}
                    onClick={() => {
                        if (studio.commit(plan.world)) {
                            toggle(false);
                        }
                    }}
                >
                    Build room
                </button>
            </div>
        </section>
    );
}

interface Design {
    readonly world: ReturnType<typeof roomPlan>['world'];
    readonly plan: ReturnType<typeof roomPlan>;
    readonly room: Room;
    readonly set: (room: Room) => void;
}
function Front({ world, plan, room, set }: Design) {
    return (
        <>
            <label>
                House front<select
                    value={room.drawing}
                    onChange={(event) => set({ ...room, drawing: event.target.value })}
                >
                    <option value="">My drawing</option>
                    {world.objects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
            </label>
            <svg
                width="100%"
                height="112"
                role="img"
                aria-label="Front view"
                viewBox={'0 0 ' + room.width + ' ' + plan.front.length}
            >
                {plan.front.map((row, y) =>
                    row.map((material, x) => (
                        <rect
                            key={x + '-' + y}
                            x={x}
                            y={plan.front.length - 1 - y}
                            width={1}
                            height={1}
                            fill={colours[material]}
                        />
                    ))
                )}
            </svg>
        </>
    );
}
function Features({ world, room, set }: Design) {
    return (
        <>
            <TerrainChoice
                label="Door width"
                choices={room.width === 12 ? [1, 2, 3, 4, 5, 6] : room.width === 6 ? [1, 2] : [1, 2, 3, 4]}
                value={room.door}
                change={(door) => set({ ...room, door })}
                unit=" m"
            />
            <TerrainChoice
                label="Door position"
                choices={[-1, 0, 1]}
                value={room.offset}
                change={(offset) => set({ ...room, offset })}
            />
            <label>
                Side windows<input
                    type="checkbox"
                    checked={room.windows}
                    onChange={() => set({ ...room, windows: !room.windows })}
                />
            </label>
            {room.windows && <PaintWindows room={room} set={set} />}
            <label>
                Bed<input type="checkbox" checked={room.bed} onChange={() => set({ ...room, bed: !room.bed })} />
            </label>
            {room.bed && (
                <label>
                    Bed drawing<select
                        value={room.furniture}
                        onChange={(e) => set({ ...room, furniture: e.target.value })}
                    >
                        <option value="">Starter bed</option>
                        {world.objects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                </label>
            )}
        </>
    );
}

function PaintWindows({ room, set }: Pick<Design, 'room' | 'set'>) {
    const [open, toggle] = useState(false);
    const materials = ['Air', 'Wood', 'Rock', 'Sand', 'Snow', 'Leaves'] as const;
    const [brush, choose] = useState<typeof materials[number]>('Air');
    return (
        <>
            <button aria-expanded={open} onClick={() => toggle(!open)}>Paint windows</button>
            {open && (
                <>
                    <small>Tap a square to paint both side walls. Air opens a view.</small>
                    <TerrainChoice label="Window brush" value={brush} choices={materials} change={choose} />
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(44px,1fr))' }}>
                        {room.panes.map((material, i) => (
                            <button
                                key={i}
                                aria-label={'Pane ' + (i + 1) + ' · ' + material}
                                style={{ borderBottom: '8px solid ' + colours[material] }}
                                onClick={() =>
                                    set({ ...room, panes: room.panes.map((value, k) => k === i ? brush : value) })}
                            >
                                {material}
                            </button>
                        ))}
                    </div>
                </>
            )}
        </>
    );
}

function Dimensions({ room, set, world }: Design) {
    return (
        <>
            <TerrainChoice
                label="Room style"
                choices={roomStyles}
                value={room.style}
                change={(style) => set({ ...room, style })}
            />
            <TerrainChoice
                label="Room width"
                choices={[6, 8, 12]}
                value={room.width}
                change={(width) => set({ ...room, width, door: Math.min(room.door, width - 4) })}
                unit=" m"
            />
            {(room.style === 'Treehouse' || room.style === 'Cellar') && (
                <>
                    <TerrainChoice
                        label="Approach"
                        value={room.approach}
                        choices={['Stairs', 'Ramp'] as const}
                        change={(approach) => set({ ...room, approach })}
                    />
                    {room.approach === 'Ramp' && <small>A gentler climb over six blocks. Try X 0, Z 1.</small>}
                </>
            )}
            <label>
                Check fit<select value={room.occupant} onChange={(e) => set({ ...room, occupant: e.target.value })}>
                    <option value="">Explorer</option>
                    {world.objects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
            </label>
        </>
    );
}
