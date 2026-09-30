// How a task card leaves the list after its done lane is clicked, in ms.
//
// The to-do apps people know (Things, Todoist, Apple Reminders, Microsoft To
// Do) all do the same two things: the ticked row stays put for a beat, so the
// eye sees what happened and a second click can take it back; then the row
// folds shut rather than vanishing, so the list closes over the gap instead of
// jumping. Shared with the tests, which step the clock through both.

/** The tick has landed and the title is struck through; a second click undoes. */
export const DONE_HOLD_MS = 600
/** The row folds to nothing; the host is told once it has. */
export const DONE_FOLD_MS = 220
