import { Copy, RotateCw, Trash2 } from 'lucide-react';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import { ruleDependsOnDeletion } from '../../world/fjord-world.ts';
export function ObjectCommands({ studio, item }: RuleFocus) {
    const { world } = studio.snapshot();
    function remove() {
        const losesRule = ruleDependsOnDeletion(world, item.id);
        const affected = world.objects.flatMap((source) =>
            source.rules.filter((rule) => losesRule(source, rule)).map((rule) => source.name + ' · ' + rule.trigger)
        );
        for (const source of world.objects) {
            if (source.abilities?.destination === item.id) {
                affected.push(source.name + ' · Teleport');
            }
            if (source.behavior?.target === item.id || source.behavior?.destination === item.id) {
                affected.push(source.name + ' · ' + source.behavior.kind);
            }
        }
        if (world.game?.objectives.some((goal) => goal.object === item.id)) {
            affected.push('Game objective');
        }
        if (
            !affected.length ||
            window.confirm('Delete ' + item.name + ' and these links?\n' + affected.join('\n'))
        ) {
            studio.remove();
        }
    }
    return (
        <>
            <input
                key={item.name}
                aria-label="Object name"
                maxLength={48}
                defaultValue={item.name}
                onBlur={(event) => {
                    const name = event.target.value.trim();
                    if (name && name !== item.name) {
                        studio.update({ ...item, name });
                    }
                    else {
                        event.target.value = item.name;
                    }
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                        event.currentTarget.blur();
                    }
                }}
            />
            {studio.snapshot().mode !== 'Create' && (
                <><div className="row">
                    <button onClick={() => studio.beginPlacement('move')}>Move object</button>
                    <button aria-label="Rotate" onClick={() => studio.update({ ...item, turns: (item.turns + 1) % 4 })}>
                        <RotateCw />
                    </button>
                    </div><details className="object-more"><summary>More actions</summary><div className="row">
                    <button onClick={() => studio.beginPlacement('copy')}>
                        <Copy />Make a copy
                    </button>
                    <button aria-label="Delete" onClick={remove}>
                        <Trash2 />Delete
                    </button>
                </div></details></>
            )}
        </>
    );
}
