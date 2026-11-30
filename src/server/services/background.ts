export function runInBackground(task: Promise<unknown>) {
  task.catch((error: unknown) => console.error("[background] task failed:", error))
}
