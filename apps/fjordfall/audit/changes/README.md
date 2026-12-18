# Testing the audit recommendations

The [original report](../README.md) preserves the starting point. These examples explain the design decisions and how to try the changed interactions.

## Keep the drawing visible while steering

| Original steering view | Same drawing with the new camera |
| --- | --- |
| ![Blueberry almost edge-on](../creations/06-whale-play.jpg) | ![Eye, flipper and spout visible while Dive and Rise remain available](06-whale-play.jpg) |

Repeat the 24 drawing actions for Blueberry, choose **Make 3D → Bring to life → Swim now**, swim forward, then [turn the phone sideways](06-whale-wide.jpg). Check for the eye and lighter belly while Dive and Rise are still available.

The old chase camera looked straight down the swimmer’s length. We reused the library trial’s three-quarter angle for free steering. The camera keeps over half the horizontal profile visible and still points mostly forward. The heading test exercises all four placement rotations. Guided landmark routes keep their own framing. This changes presentation only.

## Recovery, sharing and stories

- In the [storage failure exercise](../arrival.md#9-recover-a-world-when-saving-fails), open Local worlds at 568 × 320. Export and Retry now precede the list. The browser check downloads the unsaved changes and restores them after reload.
- Host a room. The selected preset now says that a spectator can keep a copy. The role menu describes driving and carrying before a change. The two-browser test exercises the transition from spectator to builder. Guest permissions and stored preset values stay the same.
- Add a postcard to a story. The caption uses the available width. Starting a deletion clears the previous saved message and asks a direct question.
