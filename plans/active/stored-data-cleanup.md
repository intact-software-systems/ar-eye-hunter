# Cleaning up old stored data

Status: slices 1, 2 and 4 are built. The maintainer chose 90 days, and 2 days for renewals
([D1472](../../docs/decisions/alm/d1472.md)). Slice 3 is planned in steps: steps 1 to 3 are built, and step 4 waits for an answer.

## Problem

This section and the evidence below describe the servers before slice 1.

Finished commands and expired state are removed by themselves. The history of rooms and players is not. Two tables grow with every
minute of play and are never emptied, and one of them grows much faster than expected: a room game that renews its presence each
second stores one history row for each renewal.

Vision: the disk stays bounded without anyone watching it, no player notices the cleanup, and a person's data does not stay for ever by accident.

## What was checked

At `f79f67a02`. "Run" means tried on a local PostgreSQL 16.16 with all 28 migrations and the real API; "read" means read in code only.

- Read: every statement under `packages/shared-server` and `apps/api-v1/src` that inserts, updates or deletes.
- Run: three Grumpy Town rooms with four browser guests each (12 players) for 10 minutes on one API process, with reloads and new rounds. One of the three rooms stayed in its lobby.
- Run: two Grumpy Town matches of two guests side by side. All stored events of one were removed during play, then each player of both reloaded.
- Run: one Fjordfall room test with shared edits and rejoining, and a shared document of 80 updates from the append-history recipe.
- Run: 2.4 million made-up room events, shaped like the real ones, for size and delete times.
- Not run: three API processes at once, Dropworks, Rallar Table, a full hour of play, a server's own disk.

## Every table

| Table                                                        | Written by                                            | Removed by                                                                                                             | Grows without end                       | Personal data                                                         |
| ------------------------------------------------------------ | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------- |
| `group_state_events`                                         | each room change (`write-group-mutation.ts`)          | **nothing**                                                                                                            | **yes, by play time**                   | account, guest and session ids, who joined, left or was removed, when |
| `client_state_events`                                        | each player change (`write-client-mutation.ts`)       | **nothing**                                                                                                            | **yes, by play time**                   | the same ids, sign-in times, device id                                |
| `crdt_updates`                                               | each shared edit (`psql-crdt-mutation-repository.ts`) | **nothing**                                                                                                            | **yes, by edits**                       | who edited, and what they wrote or drew                               |
| `crdt_snapshots`                                             | an administrator's compaction                         | **nothing**; a compaction adds one and removes no update                                                               | only when an administrator compacts     | document content                                                      |
| `crdt_documents`                                             | the first edit of a document                          | **nothing**; its lifecycle state changes, the row stays                                                                | yes, one row per document               | an account id in personal documents                                   |
| `runtime_state_store`                                        | almost every command                                  | `RuntimeStateExpiryWorker`, every 60 s; RTC round-trip rows have their own sweep                                       | the rows below that never expire        | user names, display names, password hashes, friends, results          |
| `resource_inbox`                                             | every command and delivery                            | `startResourceInboxExpiryEviction`, every 15 s                                                                         | no: a day by default                    | command content                                                       |
| `resource_inbox_results`                                     | every finished command                                | the same sweep                                                                                                         | no: a day by default                    | result content                                                        |
| `app_data_store`                                             | room-owned saves of an application                    | with the room (`room-owned-app-data.ts`), when an expired row is read, or an administrator's prune; no timer sweeps it | possible; the API writes none by itself | the application's own                                                 |
| `rtc_topology_delivery_log`                                  | each published connection layout                      | `compact-rtc-topology-delivery-entries.ts`, every 60 s, pages of 1,000, after 24 h                                     | no                                      | room ids                                                              |
| `rtc_topology_delivery_stream`, `rtc_topology_replay_cursor` | each API process                                      | `p-sql-rtc-topology-replay-maintenance.ts`, in the same run                                                            | no                                      | none                                                                  |

So the earlier reading is right, and it holds for `crdt_snapshots` and `crdt_documents` too. No statement deletes from any of the
five. `_prisma_migrations` is the only other table and holds one row per migration.

Rows in `runtime_state_store` that never expire (`NEVER_EXPIRE_AT_TIMESTAMP`):

- Accounts, friends profiles, parties, and each player's principal and device. A guest is a player too: the run left 3.6 KB for each guest.
- Rooms and their members. A temporary room goes seven days after it was archived; a small marker stays so that its id is not used again. A persistent room stays.
- The last connection layout and its fingerprint of each room: 2.5 KB. The retirement of a room does not list them (read).
- Tournaments, brackets and results. They are the result history players see, not a log, and are outside this plan.

## Growth

Measured in the run, from minute 1 to minute 7 (1.3 player-hours), on a machine that was too busy to renew on time. In the last minute both matches were interrupted; that part is not used:

| Table                    | Rows per player-hour | Bytes per player-hour, with indexes and TOAST | Kept        |
| ------------------------ | -------------------: | --------------------------------------------: | ----------- |
| `resource_inbox`         |                7,200 |                                         27 MB | about a day |
| `runtime_state_store`    |                4,000 |                                         16 MB | about a day |
| `resource_inbox_results` |                2,100 |                                        3.5 MB | about a day |
| `group_state_events`     |                2,000 |                                        4.2 MB | for ever    |
| `client_state_events`    |      one per connect |                                         small | for ever    |

96 of every 100 room events were `session-heartbeat`: a renewed presence with nothing new in it. The game sets the pace:

| Game                    | Presence renewed every                                   | Room events per player-hour | Bytes per player-hour |
| ----------------------- | -------------------------------------------------------- | --------------------------: | --------------------: |
| Grumpy Town             | 1 s (`town-server.ts`)                                   |                       3,600 |                7.9 MB |
| Dropworks               | 2.5 s (`enter-workshop.ts`)                              |                       1,440 |                3.2 MB |
| Rallar Table, Fjordfall | 20 s at the most often (`SESSION_HEARTBEAT_INTERVAL_MS`) |                 at most 180 |        at most 1.0 MB |

The rows are computed from those settings, not measured. The bytes use 2,197 bytes per room event, measured on 2.4 million rows (1,024
table, 1,173 indexes), and 3,437 bytes per player event (100,000 made-up rows). The last line counts a signed-in player, whose player session
renews too. A guest's does not. All other room events together were about 70 per player-hour; the sums below use 100, or 0.22 MB.

A shared edit costs about 2.8 KB: Fjordfall's envelopes were 1.5 KB on average (7 edits only), and 50,000 made-up rows of that size gave 2,780 bytes each.

Assumptions: 50 invited people, 2 hours each, every day: 100 player-hours a day. "Even" gives each of the four games a quarter.
"Worst" is Grumpy Town only. A Fjordfall player makes 600 edits an hour. GB is 10^9 bytes.

| After     | Player-hours | Events, even | Events, worst | Shared edits, even | Events without renewals |
| --------- | -----------: | -----------: | ------------: | -----------------: | ----------------------: |
| 1 month   |        3,000 |        10 GB |         24 GB |             1.3 GB |                  0.7 GB |
| 3 months  |        9,000 |        29 GB |         71 GB |             3.8 GB |                  2.0 GB |
| 12 months |       36,500 |       119 GB |        289 GB |              15 GB |                  8.0 GB |

The tables that are cleaned hold one day of play: about 4.7 GB at that load. They are the larger part for the first weeks. The database copies grow with the events as well,
because each daily full copy holds them.

## The cleanup that exists

| Loop                                                    | Runs                                                                                | One run removes                  | Path                                                            |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------- | -------------------------------- | --------------------------------------------------------------- |
| Expired commands and results                            | every 15 s in each of the three processes                                           | everything due, in one statement | a timer outside AppInbox, recorded in the direct-write registry |
| Expired state                                           | every 60 s in each process                                                          | everything due, in one statement | the same                                                        |
| Layout log                                              | every 60 s in each process, for one stream at a time                                | up to 1,000 rows a page          | the same                                                        |
| Archived rooms (`start-group-retention-reconciliation`) | every 60 s in each process; all three name the same command, so the inbox keeps one | one room for each command        | **AppInbox** (`GROUP_RETENTION_RECONCILE`)                      |
| An administrator's prune (`maintenance.prune-expired`)  | only when asked, with a check of the administrator's session on each page           | a page at a time                 | AppInbox, then an outbox entry for each page                    |

The fourth loop has all that history needs: a timer, one command for the whole cluster, a bounded page and an AppInbox transaction.

## Who reads old rows

| Reader                                                | What it needs                                           | What removal does                                                                                                                                                  | Safe limit                                |
| ----------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| A repeated command whose receipt is still stored      | the one event its receipt names                         | the answer is 400 instead of the first result (run, for a room and a player command)                                                                               | longer than the finished retention R      |
| Reconnect and catch-up of rooms and players           | the current state only                                  | nothing: with all events removed, a room read and a heartbeat answered 200, and both players came back into the same running match, as in the untouched room (run) | none                                      |
| The event pages (`.../events/page`)                   | rows after a cursor                                     | the page goes on from the oldest kept row and does **not** say that rows are missing (run)                                                                         | the kept time, stated in the API contract |
| Newest events, room statistics, admin support explain | the newest few                                          | a quiet room shows a shorter list or none (read)                                                                                                                   | the kept time                             |
| Admin overview                                        | row counts                                              | smaller numbers                                                                                                                                                    | none                                      |
| Layout replay                                         | its own log                                             | not touched                                                                                                                                                        | -                                         |
| Tournaments                                           | their own rows                                          | not touched (read)                                                                                                                                                 | -                                         |
| Foreign keys                                          | none on the two event tables                            | -                                                                                                                                                                  | -                                         |
| A shared document's catch-up                          | every update after the reader's position, or a snapshot | a reader at update 10 got 41 to 80 with no sign that 11 to 40 were gone (run); the page asks for a snapshot only when it has no position yet (read)                | **never remove single updates**           |
| A document's compaction, lifecycle change or erase    | every update from 1 without a gap                       | compaction answers 400 (run); the integrity check still says `valid` (run)                                                                                         | **never remove single updates**           |

The 400 was reached by removing the event and the command's queue and result rows by hand, with the receipt left in place. While the queue and result rows are
there, the repeat still gets its first answer without the event (run). All of them last about R, so the receipt can be the last one left.

R is 24 hours by default and at most 30 days (`RALLAR_APP_INBOX_FINISHED_RETENTION_MS`). After R the receipt is gone, and a repeat is judged as a new
command: the run answered 409 `group-already-exists`. So **no event may be removed before R has passed**, and the API must refuse to start with a kept time that is not longer.

Without a new index a page of 1,000 rows reads the whole table: 5.8 s at 2.4 million rows. With an index on event type and time it is found in 1 to 8 ms, and removed in about 10 ms.
The index costs 49 bytes per row before compaction. Removed space is not given back to the disk but is used again: after 202,000 removed and 150,000 new rows
the table had not grown. So the cleanup should start before the tables are large.

## Design

**No write outside AppInbox.** This plan adds none.

1. A timer in each process, every minute, names one command for each event table: `STATE_EVENT_RETENTION` with the table and the minute as its identity, as
   `start-group-retention-reconciliation` does. The inbox keeps one of the three.
2. `read` finds at most 1,000 keys past their kept time, outside the transaction. `compute` and `validate` are pure: each row's age is checked against the two limits.
   `write` deletes by key inside the AppInbox transaction, together with the command's result. Events never change, so a row that is already gone is not a conflict.
3. Two limits, in the API configuration: one for `session-heartbeat` events, one for the rest. Each must be at least a day longer than R, or the API does not start.
4. One new index on each event table: `(event_type, occurred_at_epoch_ms)`.
5. The event page says when its cursor is older than the kept time, so a gap is not silent.

**Capacity.** 1,000 rows a minute are 1.44 million a day for each table. Grumpy Town, the game that writes most, stores 3,600 room events per
player-hour, so the removal keeps up with about 400 of its player-hours a day; above that the table grows again. The worst case above is 100
player-hours, or 0.36 million rows. A backlog goes at the 1,000 rows a minute less what expires meanwhile: each million expired rows takes 17 hours
when nothing is added, and 22 hours at the worst case. These times are computed, not run.

Set aside:

- A timer that deletes directly, like the two expiry loops, would be a new write outside AppInbox. It is not needed.
- The administrator's prune needs a signed-in administrator on each page, so it cannot run by itself.
- Not storing renewals at all would save the most. It also changes what a receipt names and what the event list shows, and the deltas read
  session events. It is worth its own look after slice 1; slice 1 bounds the cost already.
- Monthly partitions would give the disk back at once, but the tables' keys do not hold the time.

### Shared documents

Single updates stay. What can go is a whole document: its updates and snapshots go with it (`on delete cascade`), and no reader finds a gap. Candidates are the document
of a room that has been removed, and a document that an administrator erased. Slice 3 removes both.
[The hardening runbook](../../docs/rallar-crdt-production-hardening-runbook.md) says that destructive compaction waits for a safety check; this plan does not add it.

### A request to delete a person's data

Built as slice 4; the choices are in [D1505](../../docs/decisions/alm/d1505.md), the steps for an administrator in
[hosted accounts](../../docs/hosted-accounts.md#delete-a-players-data). One request runs these steps, each an AppInbox command of its own:

1. Block the account and end its sessions.
2. Remove the entry in the friends of others, 50 lists a transaction, and the same friends from the player's own list. The last of them deletes that list.
3. Leave the party, a match search and the rooms with the existing commands. An owned room goes to another member, or closes.
4. Remove the personal documents, 5 a transaction.
5. Take the name off the edits in documents shared with others, 500 a transaction (proposed, question 2).
6. Remove the principal, devices, a friend list that a closing connection stored again, an unused code for a new password and the account, 100 rows a transaction. The
   account and its username go together, last.

A search of every table on PostgreSQL, before and after, for a player with a friend, a party, two owned rooms, a joined room, a personal and a
shared document:

| Where                                                                                         | Holds          | Goes                                                 |
| --------------------------------------------------------------------------------------------- | -------------- | ---------------------------------------------------- |
| account, principal, devices, friends profile, friends of others, party, personal documents    | name and id    | with the command                                     |
| `resource_inbox`, `resource_inbox_results`, expiring rows of `runtime_state_store`            | name and id    | by their own expiry, commands and results in about R |
| `client_state_events`, `group_state_events`                                                   | id             | after the kept time                                  |
| room, member, presence-admission and layout rows of `runtime_state_store`                     | id             | with the room; a lasting room's rows stay            |
| the columns beside each edit in `crdt_updates` of documents shared with others                | name and id    | with the command, question 2                         |
| the stored edit itself, in the same rows                                                      | id and content | **stays**, question 2                                |
| tournaments and results (read in code, not run)                                               | id             | **stays**, the default of question 1                 |
| weekly series and tournaments the player organized (read, not run)                            | id             | **stays**; nobody can change them afterwards         |
| device consents of room events: in the event's rows and its seat reservations (read, not run) | id             | with the seat or the end of the event                |

The player events are not removed early after R: that would need a second command a day later, and they go after 90 days anyway.
Where database copies are set up, they hold everything for 14 more days ([D1471](../../docs/decisions/alm/d1471.md)).

The search is repeated on three processes by a proof that no CI lane runs yet. From `packages/shared-test`, with a test database:

```sh
bun run black-box-runner/cluster-proofs/account-removal/api-v1-account-removal-proof.mts --backend=postgres \
  --port=19880 --secondary-port=19881 --tertiary-port=19882 --artifact-dir=../../tmp/api-v1-black-box/account-removal
```

## Slices

| Slice                              | Accepted when                                                                                                                                       | Tests                                                                                                                                                                                                                                           |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Room and player events (built)  | both tables stop growing past their kept time, on three processes, and a repeated command inside R still gets its first answer                      | pure compute and validate at each limit's edge; PostgreSQL: a page, a second run, two runs at once, a rollback; start-up refusal; a black-box recipe on three processes with one short kept time; the medium-scale gate; query plan of the page |
| 2. The page says it is cut (built) | a cursor older than the kept time gets a named answer                                                                                               | route test, OpenAPI contract, the cursor-paging recipe                                                                                                                                                                                          |
| 3. Whole documents and idle guests | a removed room's document, layout rows and guests without a room are gone; an erased document's content is gone; a late edit does not bring it back | erase and retirement on PostgreSQL, late append, catch-up of a removed document                                                                                                                                                                 |
| 4. Delete a person's data (built)  | after the command and R, no row in any table holds the person's name or account id, except what the maintainer chose to keep                        | a search of every table for the ids before and after                                                                                                                                                                                            |

### What slices 1 and 2 built

- The command, its rules and its SQL are in `packages/shared-server/rallar-system/state-events/retention/`. The API starts the timer beside the one for archived rooms.
- The limits are `RALLAR_STATE_EVENT_HISTORY_RETENTION_MS` (90 days) and `RALLAR_STATE_EVENT_HEARTBEAT_RETENTION_MS` (2 days). The API does not start when one is less than a day longer than R.
- An event page whose cursor is older than the kept time answers 410 with `state-event-cursor-expired`. A page that asks for renewals alone is judged by their 2 days.
  Any other page is judged by the 90 days, so a page of all types does not say that renewals between 2 and 90 days old are gone.
- A new event type does not compile until it is named as history.
- An event page leaves out rows past their kept time that wait for their removal, in both tables. Before, a page could end at such a row, and the
  next request with that cursor got 410; starting again gave the same page. The page still reads by its own index: on PostgreSQL 16 with 600,000
  rows, the first page of a room with 28,000 expired rows in front took 25 ms, a page after a cursor 0.2 ms. The list of the
  newest events has no cursor to refuse, so it can still show a row until it is removed.

### What is left of slice 1

- The medium-scale gate passed on 2026-12-30 on a quiet machine: 2,842 steps, none failed. An earlier run on an overloaded machine passed 2,775
  steps and failed the last one, that all rooms' connection layouts have settled. The page filter was added after the run that passed.
- `npm run test:api-v1:black-box:postgres:state-event-retention` proves the removal on three processes. No CI lane runs it yet.

### Slice 3 in steps

| Step                                    | Accepted when                                                                                                                                      |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. A removed room takes all (built)     | when a temporary room retires, also one that its owner deleted, its shared documents with every update and snapshot, and its layout rows, are gone |
| 2. An erased document's content (built) | `destroy-document` removes the updates and snapshots; the document row stays as `destroyed`, so a late edit gets `document-destroyed`              |
| 3. The guests of a removed room (built) | the retirement also removes the principal, device and friends profile of each guest who could play in that room only                               |
| 4. Rooms that nobody opens any more     | waits for the question below                                                                                                                       |

**Which rows stayed.** Run at `fe7ddf8d0` on PostgreSQL with three API processes: a temporary room of two guests, and one of two signed-in players
who drew in a shared document. The rows that do not expire, after each room had retired:

| Rows                                              |  Guest room | Drawing room | Now                |
| ------------------------------------------------- | ----------: | -----------: | ------------------ |
| the marker that keeps the room id from being used |           1 |            1 | stays              |
| connection layout, 3 rows                         |      1.9 KB |       1.3 KB | gone with the room |
| the document and its two updates                  |           - |       2.4 KB | gone with the room |
| principal, device and friends profile of a guest  | 3.3 KB each |            - | gone with the room |

**Step 1.** `GROUP_RETENTION_RECONCILE` does it in the transaction that retires the room. A room with more than five documents loses five
each time the scan reaches it, and retires with the last page. The scan reads 100 rooms a minute in each process, over all rooms and the markers of
removed ones, so with many rooms a page waits longer than a minute. A document always goes whole. The first write of each page stores the room
unchanged at the revision that was read. So a room or a document that changes between the read and the write is a conflict, nothing goes, and
the command starts again. Of two processes with the same page, one commits. Deleting a document of 20,000 updates took 12 ms.

**Finding a room's documents** has no index that fits. It is a read outside the transaction, only for a room that is due, and its time grows with all
documents on the server: 107 ms at 50,000 and about 500 ms at 250,000. It holds up no player, and no index is added now. When the
server nears 250,000 documents, or the `read` phase of `group-retention` takes half a second, a migration adds an index on the room
reference of the documents with room scope, and the query plan is measured before and after.

**A temporary room that its owner deletes** retires seven days after the deletion, by the same command and with the same pages. The marker keeps the
moment of the deletion. A test with a real scan showed that the scan used to pass such a room by. A persistent room that its owner deletes
still stays with its documents, and belongs to step 4.

Settings that an owner stored for a room's layout (`group-topology:config*`) are not part of this step.

**What a player loses, and when: nothing they could still open.** No time changes. A temporary room can be entered again as long as before: 15 minutes
after the last player left in Dropworks and Grumpy Town, 4 hours at Rallar Table. Then it is archived, and from there on nobody can enter it or open its
documents. Seven days later it retires, and only now its documents go. An administrator could export them until then.
Nobody can enter a room after its owner deleted it, as before.

**A Fjordfall family that comes back after days** finds its island. Fjordfall makes persistent rooms (`connect-room.ts` asks for no
retention), and the timer neither archives nor retires these. The shared island is in the room's document alone, unless a player saved it to
their own library, so this step must never reach a persistent room, and a test holds that.

**Step 2.** Erasing a document removes its updates and snapshots in the AppInbox transaction that marks it `destroyed`.

- The row stays with its append position. The counts of updates, snapshots and bytes are zero, because each read compares them with the rows.
- A reader gets an empty page and no snapshot. A late edit gets `document-destroyed`, as before. The same erase request gets its first
  answer, as before, and a new erase of the same document is accepted, as before.
- An edit that was accepted before the erase and is sent again as a new command gets `document-destroyed`: its row is gone.
- An edit that commits between the read and the write of the erase is a conflict; nothing goes, and the command starts again.
- `redact-payloads` removes nothing: it is an export without the payloads. The lifecycle command removes nothing either. It can open an
  erased document again. The document starts empty, and its next edit takes the next append position. Edits that build on the erased
  ones cannot be applied, so use a new document instead.
- The commands that carried the edits leave the queue and its results after R, like all finished commands.

| Updates in the document | Transaction before | Transaction now | Read before the transaction |
| ----------------------: | -----------------: | --------------: | --------------------------: |
|                      80 |               5 ms |            8 ms |                       20 ms |
|                  20,000 |               8 ms |           30 ms |                       2.1 s |
|                 100,000 |            not run |          163 ms |                        12 s |

The transaction stays short, so the document goes whole and needs no pages. The read loads every update to check the document, as before. The result
no longer builds a debug bundle that only `redact-payloads` returns; with 20,000 updates that saved about 1.8 s twice.

**Step 3 needs no new kept time, setting or default.** An ordinary guest's id is made from the room and a secret in the browser
(`room-guest-credential.ts`), so it opens no other room, and it is of no use once its room is gone. When a temporary room retires, the same transaction
removes the player, the devices and the friends profile of each of its guests, also of those who left earlier. A row that changes between
the read and the write is a conflict, and the room and its guests stay until the command runs again.
Removing a room's guests is one transaction: 1,000 guests take 0.6 s and 5,000 about 14 s, against a statement limit of 20 s.

A guest of an event or a booking has one id for several rooms. The member row tells them apart: it names the booked or court seat, and the room of
an event names its event. Their rows stay. They would have to go with the last of their rooms. A game night
at Rallar Table is an event, so its guests are among them, at 3.3 KB for each guest. That is the next step to plan.

**Question for the maintainer (step 4).** "A room that is not temporary, such as a Fjordfall island, stays for ever, also when nobody opens it again. Should such a room be removed some day?"

| Option                               | Cost to players                                                       | Disk                                 |
| ------------------------------------ | --------------------------------------------------------------------- | ------------------------------------ |
| 1. **Keep them (recommended today)** | none                                                                  | grows with each island; not measured |
| 2. After a year without a visit      | a family that returns later finds no island, unless they had saved it | stops growing after a year           |
| 3. After 90 days without a visit     | the same, much sooner; a school holiday apart is close to it          | smallest                             |

Recommended: keep them while at most 50 invited players are on the servers, and ask again with a measured size. Nothing is removed until there is an answer.

The proof of step 1 on three processes, run in `packages/shared-test`; no CI lane runs it:

```sh
bun run black-box-runner/cluster-proofs/room-retirement/api-v1-room-retirement-proof.mts --backend=postgres \
  --port=19680 --secondary-port=19681 --tertiary-port=19682 --artifact-dir=../../tmp/api-v1-black-box/room-retirement
```

### Building the index during a rollout

The rollout stops the API before it migrates (`scripts/hosted-rallar/controller/08-rollout-controller.sh`), so no command waits for the index:
the build makes the stop longer. At 2.4 million room events (2.7 GB) on a busy development machine that was 3.7 s, and it grows with the table.

The migration uses a plain `create index`. It either succeeds or leaves nothing behind. `create index concurrently` took 4.3 s, helps only
while the API writes, and leaves an invalid index when it fails. The statement timeout of 20 s belongs to the API's application pool
(`api-v1-database-lifecycle.ts`); `prisma migrate deploy` connects by itself and does not have it (read), so a long build is not cut off by it.

**Before the merge, count the rows of both tables**: the count tells how much longer the stop is and how long the first backlog takes.

The index is 113 MB at that size. A page is found in 1 to 6 ms with a backlog and in 0.1 ms with nothing due, and 1,000 rows are removed in 16 ms.

## Questions for the maintainer about a removed person

Question 1 has not been asked yet and has a default. Question 2 has been asked and is not answered yet; its recommended option is built as a
proposal ([D1505](../../docs/decisions/alm/d1505.md)).

### 1. Tournament results

"When a player's data is deleted, what happens to that player in finished tournaments?" The rows hold the account id and no name (read).

| Option                                  | Cost to players                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------------- |
| 1. **Keep the id (recommended)**        | none: brackets and winners stay right. The id leads to no name once the account is gone     |
| 2. Put "removed player" in its place    | brackets stay readable. Two removed players must stay apart, so each needs a new made-up id |
| 3. Delete the tournaments of the player | the other players lose their results                                                        |

**Chosen as the default: 1.** It needs no work and costs the others nothing. It can be changed later, because the rows keep the id that a later
command would look for. Option 2 is a new command that rewrites finished results.

### 2. Edits in documents shared with others

"When a player's data is deleted, what happens to what that player wrote or drew in shared documents?" Each edit was stored with the username,
the account id and its content (run). One edit cannot be taken out: later edits build on it, and a reader would not notice the gap.

| Option                                                 | Cost to players                                                                                  |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| 1. Keep the edits with the name on them                | none for the others; the person's name stays for as long as the document                         |
| 2. **Keep the edits, take the name off (recommended)** | none seen; the shared work stays whole. An administrator can no longer look up who made the edit |
| 3. Delete each document the person edited              | the others lose shared drawings and buildings, also their own part                               |

Recommended: 2. It replaces the username and the account id beside the stored edits, a page at a time, as one more step of the removal. What the
person wrote stays; if that itself names the person, an administrator erases the document.

The size of the work, measured on 2026-12-31. The username is only in the column `principal_id`. The account id is in the column `actor_id` and, when the
browser wrote it, also inside the stored edit, which has a hash.

| Who reads the two columns         | What it does with them                                                                           |
| --------------------------------- | ------------------------------------------------------------------------------------------------ |
| the limit of edits a minute       | counts `actor_id` over the last minute, for the person who edits (read)                          |
| a repeated edit                   | is recognised by its id and hash; the answer gives the columns back as they are stored now (run) |
| catch-up, debug export and backup | pass both on; the browser uses neither (read)                                                    |
| the row decoder                   | needs text in both, so they take a fixed word and not null (read)                                |
| the integrity check               | stays `valid` with both replaced (run)                                                           |
| authorization and audit           | nothing: they use the session and the command (read)                                             |

- **Only the columns** (the name goes, the id stays inside the edits; built): one more scope of the page command, a read and an update beside the ones for
  personal documents. No document row changes, so nobody's edit meets a conflict.
- **Also the id inside the edits**: each edit is decoded and written again with a new hash, and the document's stored byte count and revision change
  with it. With the old hash the document cannot be read (run). An edit made at the same time then meets a conflict and is tried again.
- Time on PostgreSQL 16 with 200,000 made-up edits of 1.4 KB, 4,000 of them by the removed person: a page of 500 edits takes 24 to 38 ms. The last
  page reads the whole table and takes 95 ms. An index on `actor_id` would be a migration of 1.4 MB, and nothing here needs it.

## Answered: how long history is kept

Asked on a decision card and answered on 2026-12-30: **90 days**. The options as the plan put them:

"How long should the servers keep the history of rooms and players: who joined, left, was removed or connected, and when? Players' games, rooms, friends, results and shared
drawings are not touched. In each option the renewals that say only 'still here' go after 2 days; they were 96% of the rows."

| Option                       | Cost to players                                                                      | Support                                    | Disk with 100 player-hours a day: even, worst |
| ---------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------ | --------------------------------------------- |
| 1. 30 days                   | none seen in play; a person's traces are gone soonest                                | a report after a month cannot be looked up | 1.3 GB, 2.2 GB                                |
| 2. **90 days (recommended)** | none seen in play                                                                    | a season of play can be looked up          | 2.6 GB, 3.6 GB                                |
| 3. For ever                  | none seen in play; a request to delete a person's data needs old room rows rewritten | everything can be looked up                | 8.7 GB, 9.6 GB after a year, and it goes on   |

Changing nothing costs 119 GB in the even case and 289 GB in the worst case after a year.

Recommended: 90 days. It holds the disk at a few GB, is long enough to look into a complaint, still leaves the evidence of a deleted room for weeks
after the room is gone, and lets personal traces leave by themselves. A longer time can be chosen later, but it brings no removed row
back. Database copies would, for 14 days, but they are off until they are set up on the server ([D1471](../../docs/decisions/alm/d1471.md));
without them a removed row never comes back.
