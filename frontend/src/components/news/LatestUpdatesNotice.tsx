import { useCallback, useEffect, useRef, useState } from 'react'
import { BellRing, RefreshCw, Sparkles, X } from 'lucide-react'
import { publicAPI } from '../../services/api'
import type { Article } from '../../types'

const CHECK_INTERVAL = 60_000

type Props = {
  currentIds: string[]
  onRefresh: () => void
}

/**
 * Quietly checks the public latest-news feed while the reader is on the homepage.
 * It never replaces an article the reader is reading: it offers a refresh banner
 * and only updates the page after the reader chooses to see the new stories.
 */
export default function LatestUpdatesNotice({ currentIds, onRefresh }: Props) {
  const [newCount, setNewCount] = useState(0)
  const [busy, setBusy] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const baseline = useRef(new Set(currentIds))

  useEffect(() => {
    baseline.current = new Set(currentIds)
  }, [currentIds])

  const check = useCallback(async () => {
    if (document.visibilityState === 'hidden' || busy) return
    try {
      const response = await publicAPI.getArticles({ page: 1, limit: 12, sort: 'latest' })
      const data = response.data.data as any
      const incoming: Article[] = Array.isArray(data) ? data : data?.articles || []
      const count = incoming.filter((article) => article?._id && !baseline.current.has(article._id)).length
      if (count > 0) {
        setNewCount(count)
        setDismissed(false)
      }
    } catch {
      // Network errors do not interrupt reading; the next scheduled check retries.
    }
  }, [busy])

  useEffect(() => {
    const timer = window.setInterval(() => void check(), CHECK_INTERVAL)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void check()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [check])

  const refresh = () => {
    setBusy(true)
    setNewCount(0)
    setDismissed(false)
    onRefresh()
    window.setTimeout(() => setBusy(false), 900)
  }

  if (!newCount || dismissed) return null

  return (
    <section
      role="status"
      aria-live="polite"
      className="radar-update-in rounded-2xl border border-cyan-200 bg-gradient-to-r from-blue-50 via-white to-cyan-50 p-3 shadow-sm dark:border-cyan-900 dark:from-slate-900 dark:via-slate-900 dark:to-blue-950 sm:p-4"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-700 text-white shadow-md">
          <BellRing className="h-5 w-5" aria-hidden="true" />
          <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-white bg-emerald-400 motion-safe:animate-ping dark:border-slate-900" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900 dark:text-white">
            <Sparkles className="h-4 w-4 text-cyan-600" aria-hidden="true" />
            {newCount === 1 ? 'A new story is available' : `${newCount} new stories are available`}
          </p>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">RADAR has published updates since you opened this page.</p>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-blue-800 hover:shadow-md disabled:opacity-60 motion-reduce:transform-none"
        >
          <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
          Show updates
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss latest updates notice"
          className="rounded-lg p-2 text-slate-500 transition hover:bg-blue-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </section>
  )
}
