import { externalReferences } from '../../library/placement/external-references.ts';
import type { Studio } from '../studio.ts';
import { signalPick } from './trace-signal.tsx';

export function toggleMember(ids: readonly string[], id: string) {
    return ids.includes(id) ? ids.filter((key) => key !== id) : [...ids, id];
}

export function GroupTools({ studio }: { studio: Studio; }) {
    const { multi, world, selected, target, partTool } = studio.snapshot();
    const item = studio.selection;
    if (!multi && !item?.group && world.objects.length <= 1) {
        return null;
    }
    if (multi) {
        return <GroupSelection studio={studio} multi={multi} />;
    }
    return (
        <div className="row">
            {world.objects.length > 1 && (
                <button onClick={() => studio.multi(selected ? [selected] : [])}>Select multiple</button>
            )}
            {item && world.objects.length > 1 && !target && !partTool?.gesture && (
                <button className="trace-signal" onClick={() => studio.pickTarget(signalPick)}>Trace signal</button>
            )}
            {item?.group && (
                <>
                    <button onClick={() => studio.ungroup()}>Ungroup</button>
                    {item.group !== item.id && (
                        <button
                            onClick={() =>
                                studio.group(
                                    world.objects.filter((o) => o.group === item.group).map((o) => o.id),
                                    item.id
                                )}
                        >
                            Set anchor
                        </button>
                    )}
                    <button onClick={() => studio.beginPlacement('move')}>Move group</button>
                    <button onClick={() => studio.beginPlacement('copy')}>Duplicate group</button>
                </>
            )}
        </div>
    );
}

interface GroupSelectionProps {
    readonly studio: Studio;
    readonly multi: readonly string[];
}

function GroupSelection({ studio, multi }: GroupSelectionProps) {
    const { world } = studio.snapshot();
    const members = world.objects.filter((o) => multi.includes(o.id));
    const targets = externalReferences({ ...world, objects: members });
    const linked = world.objects.filter((o) =>
        !multi.includes(o.id) &&
        (targets.includes(o.id) || externalReferences({ ...world, objects: [o] }).some((id) => multi.includes(id)))
    );
    return (
        <>
            <small>Tap objects or drag a rectangle. The first object is the anchor.</small>
            <div className="row">
                {members.length > 0 && (
                    <label>
                        Anchor<select
                            value={multi[0]}
                            onChange={(e) =>
                                studio.multi([e.target.value, ...multi.filter((id) => id !== e.target.value)])}
                        >
                            {members.map((o) => <option value={o.id} key={o.id}>{o.name}</option>)}
                        </select>
                    </label>
                )}
                {linked.map((o) => (
                    <button key={o.id} onClick={() => studio.multi([...multi, o.id])}>Include linked {o.name}</button>
                ))}
                <button
                    disabled={members.length < 2}
                    onClick={() => {
                        if (studio.group(multi, multi[0])) {
                            studio.multi(undefined);
                        }
                    }}
                >
                    Group
                </button>
                <button onClick={() => studio.multi(undefined)}>Done selecting</button>
            </div>
        </>
    );
}
