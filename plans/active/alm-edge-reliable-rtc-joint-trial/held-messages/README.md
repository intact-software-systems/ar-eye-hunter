# Messages that the server held, rounds 65302 to 65304

An extract for whoever looks into why the server held single senders' messages while it delivered newer ones of others. The finding and what it does not show: [the losses, traced](../../alm-edge-reliable-rtc-joint-trial.md#the-losses-with-the-slowed-page-traced). Code of the runs: harness c9bb3445f, product of T `main` at 894c8f8a7, and O that with `../o.patch`.

**`<way>-<round>.jsonl`,** the six runs that lost pairs. The first line tells the run: the slowed page, when it was slow, and about once a second the longest standstill of the server. Then one line for each message handed over, in the order of sending. `sentAtS` is from the start of the sending, every other time from the message's own send, in seconds.

- `serverIntakes`: each time the server took the message in, and how it judged it.
- `serverEnd`: when the server's own receipt for it ended, and as what.
- `named`: for each player named as missing, when the first copy arrived, by which route, and when the server had that player's confirmation. `null` is never.

**The traced sender:** p6 in `O-65304.jsonl`, messages `p6-32` to `p6-41`. Of the six players named, five never got them; the sixth, p3, is the slowed page. For comparison in the same stretch: p8, p10 and p11.

**`O-65304.api.log.gz`** is the server's whole log of that run. It does not log when it tries to send a copy of a room message, so the time of the attempt is missing: only intake, confirmations and end are there. Find a message in it by its `msgId`.

The raw records and logs of the other runs lie only on the machine of the trial, and go with it.
