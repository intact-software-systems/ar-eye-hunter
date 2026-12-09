import { AL_RECEIPT_DEADLINE_GRACE_MS } from '@shared/al-contracts/al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { AL_RECEIPT_RECORD_WINDOW_MS } from '@shared/alm/receipt-record/validate-al-receipt-record-opening.ts';

/** The round trips to the database a run adds its shape's latency to. */
export const ROOM_SEND_DELAYED_ROUND_TRIPS: readonly string[] = [
    'Every statement the three instances send outside a transaction waits the delay before it is sent.',
    'A transaction waits the delay after BEGIN, before each of its statements and before COMMIT or ROLLBACK, and ' +
    'holds its connection and its locks through all of it.',
    'A savepoint waits the delay before it opens, and again after it when it is rolled back.',
    'Every NOTIFY publish waits the delay before it is sent: a copy\'s live notice and the announcement of a receipt ' +
    'row.'
];

/** What reaches or leaves the database in a run with no latency added to it. */
export const ROOM_SEND_UNDELAYED_ROUND_TRIPS: readonly string[] = [
    'The delivery of a NOTIFY to its listeners.',
    'LISTEN and UNLISTEN.',
    'The opening of a connection, and the statement each pool is probed with.',
    'A second protocol round trip inside one statement: a describe before an execute, the first use of a prepared ' +
    'statement.',
    'The `set local` pair around a custom-planned statement.',
    'The warm-up of the application pools before the send window.',
    'The wait for a free connection of a pool, which is the pool\'s own time and no round trip.'
];

/** What a run of the cell does not show, or shows differently from a deployment. An artifact carries the list. */
export const ROOM_SEND_CELL_LIMITS: readonly string[] = [
    'One event loop runs the three instances and the load, where a deployment gives each instance a process. With ' +
    'no latency added the loop is busy most of the time, and runs of one shape differ from one another at the high ' +
    'percentiles of the delay from offer to complete receipt, so one run is no figure: an absolute delay at +0 ms ' +
    'measures the harness as much as the server.',
    'The delay is a timer in the run\'s process: it fires late on a busy loop, so the latency added to a round trip ' +
    'is at least the shape\'s and often more.',
    'The room authorizer admits a fixed audience and reads nothing. The API\'s reads the room\'s snapshot for each of ' +
    'the three decisions a send takes, and once more for each replay and each second dispatch: at least three ' +
    'round trips a send that no run pays.',
    'No AppInbox reader (VARIANT ONLY: unless --receipt-end is direct-with-app-inbox-readers or app-inbox), ' +
    'heartbeat, presence or connect traffic runs beside the sends: the pools and the loop have ' +
    'only the sends to serve. Of the diagnostics sinks only the delivery one is installed, the group formation ' +
    'metrics recorder the API installs there, counting in memory.',
    'A recipient has no client runtime. Its socket takes every frame the server writes: a repeated copy, which a ' +
    'client drops, and of a send that names an ordering key a copy ahead of its track, which a client holds back; ' +
    'it sends no gap NACK of its own. A copy counted here was written to the recipient\'s socket, which is no ' +
    'delivery to an application.',
    'A silent recipient reads every copy written to it and never ACKs one, so the receipt of every send stays open ' +
    'until the send\'s lifetime ends and then times out, and the WS server\'s live resend writes the copy to it ' +
    'again meanwhile. Each other recipient ACKs as in a run without one.',
    'Nothing reorders a copy of an unordered send. A send that names no ordering key is on no track, so neither ' +
    'the server nor a client holds its copy back for an earlier send of its publisher: the copies a run of ' +
    'unordered sends counts as written ahead of an earlier send stay out of order, where a client puts the same ' +
    'count of a run on the ordering key right.',
    'The envelope carries no room send fence, which a browser\'s room send carries and the server checks.',
    'A frame enters at the server\'s `acceptIncomingMessage`, below the socket bridge: its size check and its JSON ' +
    'parse are no part of a run, and a session is a socket object with no WebSocket.',
    'Under the sender recovery `client-stand-in` a publisher answers gap NACKs and repair requests, holds the ' +
    'first-hop wait and ends a send as the product\'s WS client does, with the product\'s own planning and limits. It ' +
    'does not model the client\'s outbound commits and engine timing or its ack-timeout schedule, and it ends a ' +
    'send on any NACK that may end one, where the client ends the message only for a relay\'s refusal or an open ' +
    'receipt removed. Under `none` a publisher offers each send once and answers nothing.',
    'What a browser does after `resync-required` or `receipt-exhausted` is not modelled: under either recovery a ' +
    'publisher goes on offering its next send, on the same track when its sends name an ordering key.',
    'The three instances count each receipt in one receipt record on PostgreSQL, and no count of open receipts ' +
    `bounds it: an open receipt's rows live until ${AL_RECEIPT_DEADLINE_GRACE_MS / 1_000} s past its send's ` +
    'deadline and a confirmation under it that long again, an ended receipt that long past the later of its ' +
    'deadline and its end, and a confirmation counted before its receipt was opened ' +
    `${AL_RECEIPT_RECORD_WINDOW_MS / 60_000} min and ` +
    `${AL_RECEIPT_DEADLINE_GRACE_MS / 1_000} s, so the rows a run holds grow with its send rate. A send to more ` +
    `than ${AL_MESSAGE_RESOURCE_LIMITS.collectionEntries} recipients, or one whose receipt the control cannot ` +
    'carry, opens no receipt; the room\'s fourteen stay far below both.',
    'The database is local, on the disk and the processor of the machine that runs the cell: its own time and its ' +
    'fsync are that machine\'s, and other work on the machine shows in the load average the artifact records.',
    'The artifact holds the report and the count of every observation list. It holds in full the later offers, the ' +
    'receipts, the controls, the sends the stand-in ended and each instance\'s live-resend counts with its ' +
    'republications read once a second; of the repairs the stand-in declined, the count by reason, the first 200 ' +
    'and one row for each send and reason; of the first offers and the ACKs, only the offers that threw; of the ' +
    'arrivals, only those at a silent recipient; and of the hand-offs, none.'
];
