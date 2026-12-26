# Rooms

| Decision    | Title                                           | Status   |
| ----------- | ----------------------------------------------- | -------- |
| [RM1](#rm1) | Discovery is a temporary view of a private room | In force |
| [RM2](#rm2) | Guest consent belongs to group membership       | In force |

### RM1

- Date: 2026-12-26
- Status: In force
- Question: How can someone find a local gathering quickly without publishing a private room?
- Options: Public listing, a same-network hint, WebRTC reachability or private invitation.
- Decision: Let a present temporary-room manager or guest event organizer opt into a renewable
  advertisement. Only configured application and workspace pairs participate. Derive the lookup
  key from the trusted request address at ingress. Return only a label, handle, availability and
  expiry during discovery. Require explicit selection before disclosing a scoped room reference.
  Keep invitation links independently usable.
- Reason, as the plan states it: Shared exits can group strangers, and peers on the same network
  can have different addresses. Discovery has no standing to authorize membership.
- Code and tests: `apps/api-v1/src/nearby/`, `packages/shared-server/rallar-system/nearby/`,
  `packages/shared-web/browser/rooms/nearby/`, `packages/tests/shared-server/rallar-system/nearby/`,
  `tests/playwright/rallar-black-box/full-stack-nearby-pickup.spec.ts`
- Source: [PR #1431](https://github.com/intact-software-systems/ar-eye-hunter/pull/1431), first increment.

### RM2

- Date: 2026-12-26
- Status: In force
- Question: How can an uninvited guest request a place and recover an approval?
- Options: Redeem a guest invitation, grant general guest administration, or use the pending member
  with a private proof binding.
- Decision: The pending group member owns consent. AppInbox commits the pending row and a
  short-lived private binding to the application, advertisement, visitor and transport digest.
  The issuing host can approve or decline that exact request. The guest can cancel. A grant
  rechecks the room, host generation, advertisement, request and capacity and writes the normal
  membership, lease and transport in the same transaction. An independently verified private
  invitation may supersede the transient request. The guest can recover an approved seat with
  the original browser proof after the advertisement ends.
- Reason, as the plan states it: Invitation redemption already includes consent. An applicant
  needs no seat or transport. Reusing group admission preserves its capacity and moderation rules
  without adding another roster or general management rights.
- Code and tests: `packages/shared-server/rallar-system/group-state/mutation/membership/guest-admission-change.ts`,
  `packages/shared-server/rallar-system/nearby/nearby-admission-service.ts`,
  `packages/tests/shared-server/rallar-system/group-state/mutation/guest-admission-change.test.ts`,
  `packages/shared-test/black-box-runner/cluster-proofs/room-events/prove-nearby-rooms.ts`
- Source: [PR #1431](https://github.com/intact-software-systems/ar-eye-hunter/pull/1431), second increment.
