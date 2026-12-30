> Draft. It becomes `docs/decisions/alm/d1489.md` only with the maintainer's answer, quoted, and with the options put to
> them. An entry records no open question.

# A guest's room is renewed beside the read of the guest's own record

### D1489

- Date: 2026-12-30
- Status: (the ruling)
- Question: whether the page of a player without an account may renew its place in the room while it reads its own client
  record, instead of after it.
- The fault: a game with a short presence lease gives a whole round of renewal one time limit. Dropworks renews every
  2.5 s and allows a round 2.5 s, under a lease of 15 s. When the page's copy of the guest's own record has lapsed, about
  once a minute, the round first read that record and then renewed the room. With answers that take 1.5 s that is 3 s. The
  round was cut before the room was renewed, the read was thrown away, and the next round began the same way, until the
  lease lapsed and the host dropped the player.
- Shown: browser runs of 2026-12-30 on `main` c3fb4ca0c with answers 1.5 s late, over HTTP and WebSocket alike. In two of
  three runs with a slow Dropworks host the renewals were cut off every 2.8 s from the 48th second on. In one of them the
  others lost the host that way, 2 s before its connection ended.
- **How little it does on `main` alone:** where two answers do not fit into 2.5 s, each takes over 1.25 s. `main` then fails
  its clock requests too and ends the connection after 50 to 70 s (D1199), mostly before the lease has lapsed. A slow guest's connection
  ended after 53 to 54 s in three of three runs. The repair counts once such a connection is kept, or where HTTP alone is
  slow, which was not measured. **It was not run in a browser without the change of D1447,** which keeps the connection of a slow player who
  does not direct the room. The figures below that name "with both" come from the two together.
- The change: for a guest the read and the renewal of the room start together, in one round and under the same limit
  (`packages/shared-web/browser/session/refresh-state-heartbeat.ts`). The renewal never used what the read brings. A player
  with an account keeps the old order, since there the first request writes.
- Not chosen: keep what the read brought although the round was cut, as the recovery of room states does. The next round
  could then pass, but each time one round is lost.
- Prices:
  1. A slow Dropworks host keeps its place until its connection ends. Three pairs, the guest takes over on `main` and with
     both: 74.0 and 73.9 s; 65.6 and 76.0 s, the fault repaired; 61.2 and 74.3 s, where `main`'s connection ended 13 s earlier
     by itself. The limit set beforehand was 5 s beyond `main`'s latest, 74.0 s, so 79.0 s.
  2. If the read fails, the round counts as failed although the server has renewed the room; the page does not take the renewed
     state, and the next round begins 0.3 s later. A renewal still under way may then overlap the next; the server ignores the
     older one. While the read keeps failing, each try now also sends a renewal, a write through AppInbox, where before it sent
     only the read.
- Remains: where one answer alone takes longer than a round may, 2.5 s in Dropworks, no renewal gets through and the player
  is dropped after about 14 s, with both as on `main`.
- It applies to every guest, also in a game without a short lease; there a round has more time and little changes.
- A player with an account meets a milder form. With Grumpy Town's limits (2 s for a round, 11 s lease) and answers 1.5 s
  late, two rounds are cut about every 22 s, then the server's own message tells the page that its session is renewed. With
  both, the player stayed on the list in three runs of 150 s. On `main` the player was gone after 66 s in three of three, as the
  connection ended. The two rounds use about 4.5 of the 11 s.
- Database writes outside AppInbox: none. Wire and public options do not change.
- Test: `packages/tests/shared-web/session/browser-session-heartbeat-recovery.test.ts`, "renews a guest's room within a
  round too short for two slow answers", with a read that answers and one that fails.
