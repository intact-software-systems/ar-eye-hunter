import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';

import { runManagedClusterProof } from '../../../../packages/shared-test/black-box-runner/cluster-proofs/run-managed-cluster-proof.mts';
import type {
    ManagedApiServerLifecycleControls,
    ManagedApiServerPlan
} from '../../../../packages/shared-test/black-box-runner/managed-api/with-managed-api-server-plans.mts';
import type { PlayedGame } from '../compute-player-rooms.ts';
import { LOCAL_ORIGINS } from '../game-origins.ts';
import { LOCAL_SERVERS_READY } from './start-local-servers.ts';
import { startRoundRobinRelay } from './start-round-robin-relay.ts';

const RELAY_PORT = 19490;
const RELAY_ORIGIN = `http://127.0.0.1:${RELAY_PORT}`;
/** The pages find the API as their deployed builds do: Rallar Table behind its own origin, the others directly. */
const PAGE_ENVIRONMENT = { VITE_RALLAR_API_BASE_URL: RELAY_ORIGIN, TABLE_API_TARGET: RELAY_ORIGIN };
const PLAYED_GAMES: readonly PlayedGame[] = ['grumpy-town', 'dropworks', 'rallar-table', 'fjordfall'];
const FJORDFALL_SCOPE = { applicationId: 'fjordfall', workspaceId: 'default', rollout: 'production' };

/** Three API processes on one database behind the relay, and the four built games, until the parent goes away. */
await Promise.all(PLAYED_GAMES.map(buildPages));
await runManagedClusterProof({
    applicationNamePrefix: 'fifty-players',
    queueWorkers: 'every-process',
    environmentOverrides: {
        CORS_ORIGINS: Object.values(LOCAL_ORIGINS).join(),
        RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON: JSON.stringify([
            { ...FJORDFALL_SCOPE, documentType: 'fjordfall', scope: 'room' },
            { ...FJORDFALL_SCOPE, documentType: 'fjordfall-library', scope: 'principal' },
            { ...FJORDFALL_SCOPE, documentType: 'fjordfall-copy', scope: 'app' },
            { documentType: '*', rollout: 'disabled' }
        ])
    },
    async runScenario({ plans, controls }) {
        await Promise.all(plans.map((plan) => restartWithSharedClock(plan, controls)));
        await startRoundRobinRelay({ port: RELAY_PORT, upstreamPorts: plans.map((plan) => plan.port) });
        const sites = PLAYED_GAMES.map(servePages);
        try {
            await Promise.all(PLAYED_GAMES.map(waitForPages));
            console.log(LOCAL_SERVERS_READY);
            process.stdin.resume();
            await once(process.stdin, 'end');
        }
        finally {
            for (const site of sites) {
                site.kill();
            }
        }
    }
});
process.exit();

/** A page refuses the time of another clock than it was configured with, and the hosted processes share one name. */
async function restartWithSharedClock(
    plan: ManagedApiServerPlan,
    controls: ManagedApiServerLifecycleControls
): Promise<void> {
    await controls.stop(plan.port, 'graceful');
    await controls.restart(plan.port, {
        ...plan,
        env: { ...plan.env, RALLAR_SERVER_CLOCK_PEER_ID: 'fifty-players' },
        logPath: `${plan.logPath}.shared-clock`
    });
}

function runVite(game: PlayedGame, words: readonly string[]): ChildProcess {
    return spawn(resolve('node_modules/.bin/vite'), [...words, '--outDir', toPagesDirectory(game)], {
        cwd: resolve('apps', game),
        env: { ...process.env, ...PAGE_ENVIRONMENT },
        stdio: ['ignore', 'ignore', 'inherit']
    });
}

function toPagesDirectory(game: PlayedGame): string {
    return resolve('tmp/fifty-players-pages', game);
}

async function buildPages(game: PlayedGame): Promise<void> {
    // The software renderer cannot draw several full Grumpy Town pictures at once, so the town uses its test picture.
    const mode = game === 'grumpy-town' && !process.env.PLAY_MACHINE?.startsWith('3/')
        ? ['--mode', 'coarse-picture']
        : [];
    const [exitCode] = await once(runVite(game, ['build', '--emptyOutDir', '--logLevel', 'error', ...mode]), 'exit');
    if (exitCode !== 0) {
        throw new Error(`The build of ${game} failed.`);
    }
}

function servePages(game: PlayedGame): ChildProcess {
    return runVite(game, [
        'preview',
        '--host',
        '127.0.0.1',
        '--port',
        new URL(LOCAL_ORIGINS[game]).port,
        '--strictPort'
    ]);
}

async function waitForPages(game: PlayedGame): Promise<void> {
    const deadline = Date.now() + 30_000;
    while (!await fetch(LOCAL_ORIGINS[game]).then((answer) => answer.ok, () => false)) {
        if (Date.now() > deadline) {
            throw new Error(`The pages of ${game} did not answer.`);
        }
        await Bun.sleep(200);
    }
}
