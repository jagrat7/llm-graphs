/** Preserve the cube's framing on the narrower dimension of a perspective viewport. */
export const PLOT_CAMERA_FOV = 38
const HALF_FOV = (PLOT_CAMERA_FOV * Math.PI) / 360

/**
 * `gutter` is the share of the width to keep clear beside the cube, for the ticks and titles
 * a narrow viewport would otherwise cut off.
 */
export function plotCameraFov(aspect: number, gutter = 0) {
  if (!Number.isFinite(aspect) || aspect <= 0) return PLOT_CAMERA_FOV
  const span = Math.min(1, aspect * (1 - gutter))

  return (Math.atan(Math.tan(HALF_FOV) / span) * 360) / Math.PI
}

/** How much smaller a lens of this field of view draws the cube than the usual one does. */
export function lensWidening(fov: number) {
  return Math.tan((fov * Math.PI) / 360) / Math.tan(HALF_FOV)
}
