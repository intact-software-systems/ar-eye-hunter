import { describe, expect, it } from 'vitest';

import { createAlmSevereStreamRecipes } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-stream-recipes.ts';

import { expectAdmittedRecipe } from '../../alm-publication-workload/publication-workload-test-point.ts';
import { toNestedCommands } from '../../to-nested-commands.ts';

const GROUP = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const PHASE_LENGTHS = { settledMs: 30_000, badMs: 150_000, recoveryMs: 60_000 };

describe('the recipes of the severe-environment stream', () => {
    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)(
        'have on %s two publishers and one page that only receives, each with a way back, all admitted by the runtime',
        (carrier) => {
            const roles = createAlmSevereStreamRecipes({ group: GROUP, carrier, phaseLengths: PHASE_LENGTHS, payloadBytes: 256 }).right
                ?.roles ?? [];
            expect(roles.map(({ role, agentCount }) => [role, agentCount])).toEqual([
                ['publisher', 1],
                ['joining-publisher', 1],
                ['subscriber', 1]
            ]);
            for (const { recipe } of roles) {
                expectAdmittedRecipe(recipe);
                const connects = recipe.commands.filter((command) => command.kind === 'rtc.connect');
                expect(connects).toHaveLength(1);
                expect(connects[0]).toMatchObject({ rallar: { rejoin: 'after-suspension' } });
            }
            const sends = roles.map(({ recipe }) =>
                toNestedCommands(recipe.commands).flatMap((command) =>
                    command.kind === 'messages.send' && 'purpose' in command
                        ? [[command.purpose, command.ttlMs, command.carrier]]
                        : []
                )
            );
            const publisherSends = [['live', 1000, carrier], ['command', 30_000, carrier]];
            expect(sends).toEqual([publisherSends, publisherSends, []]);
        }
    );
});
