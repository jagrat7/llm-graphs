export type PickLimits = { count: number; perVendor: number }

/** How many models the chart opens on, and the most one vendor contributes. */
export const DEFAULT_PICK_LIMITS: PickLimits = { count: 9, perVendor: 3 }

/** A phone's chart is a few centimetres wide, so it opens on a few labs' best model each. */
export const PHONE_PICK_LIMITS: PickLimits = { count: 4, perVendor: 1 }
