import { utimesSync } from 'node:fs'

export interface ActivityHeartbeat {
  /** Runs `work` as an agent turn: the file shows activity until it settles. */
  track<T>(work: Promise<T>): Promise<T>
}

const INTERVAL_MS = 60_000

/**
 * The mtime of `file` is the time of the last agent activity, which the VM auto-stop watcher
 * (deploy/agent-vm/image/fabrium-auto-stop) reads as the start of the idle time. It is touched
 * when a turn starts, every minute while any turn runs, and when a turn ends. A turn never
 * fails because of the file: the first error is logged, and the others are dropped.
 */
export function activityHeartbeat(file: string): ActivityHeartbeat {
  let running = 0
  let timer: NodeJS.Timeout | undefined
  let warned = false

  const touch = (): void => {
    try {
      const now = new Date()
      utimesSync(file, now, now)
    } catch (err) {
      if (warned) return
      warned = true
      console.warn(`[activity] cannot touch ${file}: ${(err as Error).message}`)
    }
  }

  return {
    async track(work) {
      touch()
      if (running++ === 0) {
        timer = setInterval(touch, INTERVAL_MS)
        timer.unref()
      }
      try {
        return await work
      } finally {
        touch()
        if (--running === 0) clearInterval(timer)
      }
    },
  }
}
