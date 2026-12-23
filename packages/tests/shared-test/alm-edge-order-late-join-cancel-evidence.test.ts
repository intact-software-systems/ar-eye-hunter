import '../setup-browser-indexeddb.ts';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { toAlmReloadCheckpoints } from '@shared-test/rallar-bb-test/conformance/alm/alm-reload-pair.ts';
import {
    createAlmConformanceRecipes,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryLifecycle } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import {
    findFirstGroupStateSnapshotRefSessionIdIsIn,
    findGroupStateSnapshotByRef,
    setGroupStateSnapshot
} from '@shared/repository/group-state-snapshots-repository.ts';
import { setAcceptedOverlayById } from '@shared/repository/overlays-repository.ts';
import { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';

import { createAcceptedOverlayFixture } from '../shared-web/authoritative-group-fixtures.ts';
import {
    ACK_UNDER_HOLD_MESSAGE_TTL_MS,
    advanceAndRun,
    openRtcHoldSender,
    type HoldSender
} from '../shared-web/messages/acknowledgement-under-hold-fixture.ts';
import { toConformanceInput } from './alm-conformance-test-input.ts';

/** Where a slow run spends its time: both stretches lie between send 4 and its cancel while send 4 leaves before the reload. */
interface RunnerPace {
    readonly name: string;
    /** From the joining page's leave to its rejoin: the room does not name it, and it has no link. */
    readonly absenceMs: number;
    /** From the rejoin, with the link up again, to the cancel. */
    readonly beforeCancelMs: number;
}

const KEY = 'edge-order-late-join';
const PAGE_TICK_MS = 100;

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function requireCell(): AlmConformanceScenario {
    const cell = createAlmConformanceRecipes(toConformanceInput('rtc')).find((scenario) => scenario.scenarioKey === KEY);
    if (cell === undefined) {
        throw new Error(`Missing ${KEY} over rtc.`);
    }
    return cell;
}

/** The send as the cell states it: volatile, receipted by its receiver, with no hop order. */
function toCellMessage(sender: HoldSender, ttlMs: number): ALMessage {
    const { qos: _qos, ordering: _ordering, ...message } = sender.createMessage('send-4', ttlMs);
    return message;
}

async function runPage(sender: HoldSender, durationMs: number): Promise<void> {
    for (let elapsedMs = 0; elapsedMs < durationMs; elapsedMs += PAGE_TICK_MS) {
        await advanceAndRun(sender, PAGE_TICK_MS);
    }
}

/** The joining page's reload as the stream's sender's page sees it: the room without it, then a re-plan that places it. */
async function runJoiningPageReload(sender: HoldSender, room: GroupSnapshot, absenceMs: number): Promise<void> {
    const { groupRevision, presenceRevision } = room.causalRevision;
    const noLink = vi.spyOn(WebRtcConnectionService.prototype, 'readyPeerIdsForLane').mockReturnValue([]);
    setGroupStateSnapshot({
        ...room,
        causalRevision: { groupRevision: groupRevision + 1, presenceRevision: presenceRevision + 1 },
        activeSessions: room.activeSessions.filter((session) => session.sessionId === sender.selfPeerId)
    });
    await runPage(sender, absenceMs);
    const rejoined = { ...room, causalRevision: { groupRevision: groupRevision + 2, presenceRevision: presenceRevision + 2 } };
    setGroupStateSnapshot(rejoined);
    setAcceptedOverlayById(toScopedOverlayId(room.group), createAcceptedOverlayFixture(rejoined, 2, ['receiver']));
    noLink.mockRestore();
}

/**
 * Runs what the stream's sender does with send 4, in the recipe's own order, on the product's RTC sender: the held
 * send, the joining page's reload and the cancel. Answers the end the cell's cancel reads.
 */
async function runCancelledSend(pace: RunnerPace): Promise<Pick<ALDeliveryLifecycle, 'state'> | undefined> {
    const { sender: joiner, receiver: streamSender } = requireCell();
    const [checkpoint] = toAlmReloadCheckpoints(joiner.metadata?.almReloadCheckpoints) ?? [];
    const sender = await openRtcHoldSender();
    const room = findFirstGroupStateSnapshotRefSessionIdIsIn(sender.selfPeerId);
    const snapshot = room === undefined ? undefined : findGroupStateSnapshotByRef(room);
    if (snapshot === undefined) {
        throw new Error('The hold sender holds no room.');
    }
    let handle: RallarMessageHandle | undefined;
    for (const command of streamSender.commands) {
        if (command.kind === 'messages.send' && 'typeId' in command && command.commandId === `${streamSender.recipeId}-send-4`) {
            expect(command).toMatchObject({ reliability: 'at-least-once', ack: 'receiver' });
            sender.faults.inject(sender.hold);
            handle = await sender.send(toCellMessage(sender, command.ttlMs ?? ACK_UNDER_HOLD_MESSAGE_TTL_MS));
            await sender.drain();
        }
        if (command.commandId === checkpoint?.receiverAbsenceEnd) {
            await runJoiningPageReload(sender, snapshot, pace.absenceMs);
        }
        if (command.kind === 'messages.cancel') {
            await runPage(sender, pace.beforeCancelMs);
            handle?.cancel();
        }
    }
    return handle?.lifecycle();
}

/**
 * The cell's cancel must read `cancelled` however long the peer's reload takes, and after it within the send's 30 s lifetime. A receipted RTC send whose 2 s deadline passes
 * while its recipient is away is charged a retry, and ends `failed` once its three are spent, a limit the product states
 * (`docs/rallar-alm-limits.md`, "Receipts"). One held while its recipient stays placed is charged nothing.
 */
describe(`${KEY} cancels its open send however slow the reload is`, () => {
    it.each<RunnerPace>([
        { name: 'the reload and the cancel within one deadline', absenceMs: 800, beforeCancelMs: 200 },
        { name: 'a deadline passes during the reload and the cancel comes past the receipt\'s budget', absenceMs: 3_000, beforeCancelMs: 12_000 }
    ])('$name', async (pace) => {
        expect(await runCancelledSend(pace)).toMatchObject({ state: 'cancelled' });
    });
});
