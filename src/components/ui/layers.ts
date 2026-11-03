// The stacking order of what floats over a page. A dialog sits at one of
// these; dropdown menus and popups at MENU_LAYER and POPOVER_LAYER (91;
// SavedViewMenu's backdrop at 90) and toasts at 100 (ToastHost), above
// everything.

/** An ordinary dialog, over the page and its panels. */
export const MODAL_LAYER = 50

/** A search palette (TaskSearch, TaskPickerModal): over ordinary dialogs, since the
 *  task picker also opens from inside one (adding time to a day). */
export const PICKER_LAYER = 80

/** A dropdown menu (AppDropdownContent): over dialogs, drawers and the
 *  pickers, since one can open from inside them; under a confirmation, which
 *  its items open. While it is open, a click outside only closes it. */
export const MENU_LAYER = 91

/** A popup (AppPopoverContent) and the list of a combobox (ProjectSelect):
 *  with the menus, for the same reasons — it opens from inside dialogs,
 *  drawers and sheets too (the tags of a task in its drawer, the client of a
 *  new task). */
export const POPOVER_LAYER = MENU_LAYER

/** A confirmation: above the app's dropdowns, not with the ordinary dialogs.
 *  A confirmation is raised *from* something — often a menu item — and that
 *  something must not end up painted over it: the first click then lands on
 *  the menu's dismiss backdrop instead of the button, so the action takes two
 *  clicks. Only toasts sit above this. */
export const ALERT_LAYER = 95

/** A drawer from the side (TaskDrawer, SyncPanel): over ordinary dialogs and
 *  the floating player. A dialog opened from inside one is inside it, so it
 *  shows over the drawer whatever its own layer. */
export const DRAWER_LAYER = 60

/** The phone's sheet of running timers: over the floating bar it slides up
 *  from (45) and the sidebar panel (59). */
export const SHEET_LAYER = 65

/** A tooltip (AppTooltip): over everything that can hold the button it
 *  names, confirmations included; under toasts. */
export const TOOLTIP_LAYER = 96
