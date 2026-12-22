import { Dialog } from "@base-ui/react/dialog"

/**
 * The header and the footer each mount their dialogs once, beside the desktop trigger. A handle
 * opens one from anywhere else, which is how the phone menu reaches them.
 */
export const settingsDialog = Dialog.createHandle()
export const sourcesDialog = Dialog.createHandle()
export const feedbackDialog = Dialog.createHandle()
