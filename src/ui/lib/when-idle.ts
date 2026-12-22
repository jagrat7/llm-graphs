/** Runs the task once the browser is first idle. Answers a function that calls it off. */
export function whenIdle(task: () => void) {
  if (!("requestIdleCallback" in window)) {
    const timer = setTimeout(task, 200)
    return () => clearTimeout(timer)
  }
  const handle = requestIdleCallback(task, { timeout: 2000 })
  return () => cancelIdleCallback(handle)
}
