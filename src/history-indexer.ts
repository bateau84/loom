export type Source = { path: string; storeID: string; scope: string; source: string }

// Only one job runs per listener. Rotate after eight batches so a busy
// project cannot keep a second one waiting for a complete backfill.
export function historyIndexer(signal: AbortSignal) {
  const pending = new Map<string, Source>(),
    failures = new Map<string, number>()
  let worker: Worker | undefined, active: Source | undefined, timer: ReturnType<typeof setTimeout> | undefined
  function schedule(delay = 10) {
    if (signal.aborted || timer || active || !pending.size) return
    timer = setTimeout(() => {
      timer = undefined
      const job = pending.values().next().value
      if (!job || signal.aborted) return
      active = job
      pending.delete(job.source)
      try {
        if (!worker) {
          worker = new Worker(new URL("./history-index-worker.ts", import.meta.url).href, { ref: false })
          worker.onmessage = (event) => finish(event.data)
          worker.onerror = () => {
            worker?.terminate()
            worker = undefined
            finish("failed")
          }
        }
        worker.postMessage(job)
      } catch {
        finish("failed")
      }
    }, delay)
    timer.unref?.()
  }
  function finish(result: string) {
    const job = active
    active = undefined
    if (!job || signal.aborted) return
    if (result === "failed") {
      pending.delete(job.source)
      if (failures.size >= 32) failures.delete(failures.keys().next().value!)
      failures.set(job.source, Date.now() + 30000)
    } else if (result !== "ready") pending.set(job.source, job)
    schedule(result === "busy" ? 150 : 10)
  }
  signal.addEventListener(
    "abort",
    () => {
      if (timer) clearTimeout(timer)
      pending.clear()
      worker?.terminate()
    },
    { once: true },
  )
  return (job: Source) => {
    if (signal.aborted || (failures.get(job.source) ?? 0) > Date.now()) return false
    if (!pending.has(job.source) && pending.size >= 32) pending.delete(pending.keys().next().value!)
    pending.set(job.source, job)
    schedule()
    return true
  }
}
