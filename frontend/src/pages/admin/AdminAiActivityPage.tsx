import { useCallback, useEffect, useState } from 'react'
import { Activity, AlertTriangle, CheckCircle2, Clock3, RefreshCw, ShieldCheck } from 'lucide-react'
import { adminAPI, type RadarAutoManageStatus, type SchedulerDesk } from '../../services/api'

function when(value?: string | null) {
  if (!value) return 'Unknown time'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Unknown time' : date.toLocaleString()
}

function outcomeTone(outcome?: string) {
  if (outcome === 'published' || outcome === 'ok') return 'bg-emerald-50 text-emerald-700'
  if (outcome === 'failed' || outcome === 'held' || outcome === 'skipped') return 'bg-amber-50 text-amber-800'
  return 'bg-slate-100 text-slate-600'
}

function describeRun(run: SchedulerDesk['runs'][number]) {
  const counts = run.did
    ? Object.entries(run.did).map(([key, value]) => `${key}: ${value}`).join(' · ')
    : ''
  return counts || run.error || 'The scheduler recorded this run without additional counters.'
}

export default function AdminAiActivityPage() {
  const [status, setStatus] = useState<RadarAutoManageStatus | null>(null)
  const [scheduler, setScheduler] = useState<SchedulerDesk | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [autoManage, schedulerDesk] = await Promise.all([
        adminAPI.getRadarAutoManage(),
        adminAPI.getSchedulerDesk(),
      ])
      setStatus(autoManage)
      setScheduler(schedulerDesk)
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Auto Manage activity could not be loaded. Please try again.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const history = status?.activityHistory || []
  const latest = status?.lastResult
  const autoRuns = (scheduler?.runs || []).filter((run) => run.job === 'radar-auto-manage')

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-blue-700">RADAR automation</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900">Auto Manage activity</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">See when Auto Manage ran, what it researched, which stories it drafted or published, what it held, and whether each scheduled run succeeded. Times are displayed in your browser's local time.</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh activity
        </button>
      </header>

      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}

      {loading && !status ? (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">{[1, 2, 3].map((n) => <div key={n} className="h-16 animate-pulse rounded-lg bg-slate-100" />)}</div>
      ) : status ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">Auto Manage</p><p className="mt-1 text-lg font-bold text-slate-900">{status.enabled ? 'Enabled' : 'Disabled'}</p></div>
            <div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">Last completed pass</p><p className="mt-1 text-sm font-bold text-slate-900">{when(status.lastRunAt)}</p></div>
            <div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">Published · latest pass</p><p className="mt-1 text-lg font-bold text-slate-900">{latest?.published || 0}</p></div>
            <div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">Held · latest pass</p><p className="mt-1 text-lg font-bold text-slate-900">{latest?.held || 0}</p></div>
          </section>

          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3">
              <div><h2 className="text-sm font-bold text-slate-900">Scheduled run timeline</h2><p className="mt-0.5 text-xs text-slate-500">Server-recorded start times, trigger source, duration and result counters</p></div>
              <span className="text-xs text-slate-500">{autoRuns.length} recent runs · {scheduler?.timezone || 'server time'}</span>
            </div>
            {!autoRuns.length ? (
              <div className="px-5 py-10 text-center"><Clock3 className="mx-auto h-7 w-7 text-slate-300" /><p className="mt-2 text-sm font-semibold text-slate-700">No scheduler runs recorded yet</p><p className="mt-1 text-xs text-slate-500">A run will appear after the next scheduled or manually triggered Auto Manage pass.</p></div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {autoRuns.map((run, index) => (
                  <li key={`${run.createdAt}-${index}`} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2"><Clock3 className="h-4 w-4 text-slate-400" /><p className="text-sm font-semibold text-slate-900">{when(run.createdAt)}</p><span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-600">{run.trigger}</span></div>
                      <p className="mt-1 break-words text-xs text-slate-600">{describeRun(run)}</p>
                      {run.ms != null && <p className="mt-1 text-[11px] text-slate-400">Duration: {(run.ms / 1000).toFixed(1)} seconds</p>}
                      {run.error && <p className="mt-1 break-words text-xs text-red-700">{run.error}</p>}
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase ${outcomeTone(run.status)}`}>{run.status}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="border-t border-slate-100 px-5 py-2 text-[11px] text-slate-400">Scheduler history retention: {scheduler?.keepDays ?? 14} days. This records run outcomes; detailed story decisions are listed below.</p>
          </section>

          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
              <div><h2 className="text-sm font-bold text-slate-900">Research and story actions</h2><p className="mt-0.5 text-xs text-slate-500">Each action is grouped under the time of the Auto Manage pass that recorded it.</p></div>
              <span className="text-xs text-slate-500">{history.length} runs</span>
            </div>
            {history.length === 0 ? (
              <div className="px-5 py-14 text-center"><Activity className="mx-auto h-8 w-8 text-slate-300" /><p className="mt-2 text-sm font-semibold text-slate-700">No detailed activity history yet</p><p className="mt-1 text-xs text-slate-500">New actions will appear after Auto Manage completes a pass.</p></div>
            ) : (
              <div className="divide-y divide-slate-100">
                {history.map((run, index) => (
                  <article key={run.runAt + index} className="p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2"><Clock3 className="h-4 w-4 text-slate-400" /><h3 className="text-sm font-bold text-slate-900">{when(run.runAt)}</h3></div>
                      <span className="text-xs text-slate-500">{run.categoriesAttempted} categories checked · {run.topicSearches} topic searches · {run.topicSearchArticles} results</span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2 text-xs">
                      <span className="rounded-full bg-blue-50 px-2.5 py-1 font-semibold text-blue-700">{run.drafted} drafts</span>
                      <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700">{run.published} published</span>
                      <span className="rounded-full bg-amber-50 px-2.5 py-1 font-semibold text-amber-800">{run.held} held</span>
                    </div>
                    {run.notes?.length ? (
                      <ul className="mt-4 space-y-3">
                        {run.notes.map((item, noteIndex) => (
                          <li key={item.id || item.title || noteIndex} className="flex gap-3 border-t border-slate-100 pt-3">
                            <span className="mt-0.5 text-slate-400">{item.outcome === 'published' ? <CheckCircle2 className="h-4 w-4" /> : item.outcome === 'held' || item.outcome === 'failed' ? <AlertTriangle className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}</span>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-semibold text-slate-800">{item.title || item.topic || item.category || 'Research activity'}</p>
                              <p className="mt-0.5 text-xs text-slate-500">{item.category ? `Category: ${item.category} · ` : ''}{item.reason || item.error || 'Activity recorded.'}</p>
                              <p className="mt-1 text-[11px] font-medium text-slate-400">Action time: {when(item.at || run.runAt)}</p>
                            </div>
                            <span className={`h-fit rounded-full px-2 py-1 text-[10px] font-bold uppercase ${outcomeTone(item.outcome)}`}>{item.outcome || 'checked'}</span>
                          </li>
                        ))}
                      </ul>
                    ) : <p className="mt-3 text-xs text-slate-500">No category-level decisions were recorded for this run.</p>}
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  )
}
