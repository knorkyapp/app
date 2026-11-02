// The stacking order of what floats over a page. A dialog sits at one of
// these; dropdowns are at 90/91 (AppMenu, WorkspaceMenu, SavedViewMenu) and
// toasts at 100 (ToastHost), above everything.

/** An ordinary dialog, over the page and its panels. */
export const MODAL_LAYER = 50

/** A search palette (TaskSearch, TaskPickerModal): over ordinary dialogs, since the
 *  task picker also opens from inside one (adding time to a day). */
export const PICKER_LAYER = 80

/** A confirmation: above the app's dropdowns, not with the ordinary dialogs.
 *  A confirmation is raised *from* something — often a menu item — and that
 *  something must not end up painted over it: the first click then lands on
 *  the menu's dismiss backdrop instead of the button, so the action takes two
 *  clicks. Only toasts sit above this. */
export const ALERT_LAYER = 95
