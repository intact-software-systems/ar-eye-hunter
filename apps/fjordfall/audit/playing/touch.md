# A personal edit in the workshop

## 1D · Tug and bend

The elephant in the [Sculpture Challenge](sculpture.md) lost its trunk against a leg during a turn. **Shape → Shape by touch → Bend** already reconnected a tip to its neighbours, but the handle ignored horizontal movement. The first regression cases failed on a diagonal tug and a sideways drag across a grid boundary.

Drag a tip sideways or diagonally. For a longer stroke use Stretch. A separate detail view below the model shows the target cells while the finger covers the mark. Shift and the arrow keys move the aim. The arrows alone adjust the tug. The preview faces the drawing so a sideways drag follows its horizontal axis. Motion is limited to six cells across and four up or down. A tug into a solid region may produce no visible change. Aim at its outer edge instead.

The opposite edge stayed fixed in the off-centre test. A 320 × 568 browser trial cancelled a diagonal drag, repeated the adjustment by keyboard and undid the accepted edit. A first attempt at the keyboard test aimed inside a solid square and correctly could not keep a change that had no effect.

## 1E · A pair or a one-off

Check **Mirror pair** with Bend or Stretch to see the axis through the occupied width. Turn it off to keep the selected tip crooked. The link lasts for this edit only. It moves matching tips in opposite horizontal directions without replacing their colours or forcing a permanently symmetrical drawing.

Choose **Move** to translate an existing part or one of the pairs the game detects. A linked move of an authored part needs a counterpart at the reflected hit. Conflicts such as locked parts or an occupied destination leave the current creation untouched. Unlink or choose another spot to proceed.

The new unit cases first showed no reflected displacement and no movement of the wheel pivots. Both empty hubs now travel with their painted rims and keep the Spin clips. Independent review prompted a further test. Sliding a Follow turns wing off its support initially showed an invalid preview. The updated preview validates parts with their new pivots and reports the missing contact before Keep edit.

All seven focused shape patch tests passed. The Shape by touch suite passed sixteen Chromium and WebKit cases across the two engines, including link, unlink, cancel, keyboard, undo and placement. These checks use browser emulation.
