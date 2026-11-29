import { useCallback, useEffect, useState } from 'react'
import { Activity, AlertTriangle, CheckCircle2, Database, HardDrive, RefreshCw, Server } from 'lucide-react'
import { apiClient, serverMessage } from '../../services/apiClient'

type Health = {
  commit: string | null
  database: { connected: boolean }
  wired: Record<string, boolean | string | null>
}
type Readiness = { success: boolean; status: string; database: boolean }
type Storage = {
  database: string
  capacityMB: number
  usedMB: number
  remainingMB: number
  usedPercent: number
  remainingPercent: number
  dataMB: number
  storageMB: number
  indexMB: number
  measuredAt: string
  measurement: string
}

function State({ ok, yes = 'Available', no = 'Not configured' }: { ok: boolean; yes?: string; no?: string }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${ok ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
    {ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
    {ok ? yes : no}
  </span>
}

export default function AdminSystemHealthPage() {
  const [health, setHealth] = useState<Health | null>(null)
  const [readiness, setReadiness] = useState<Readiness | null>(null)
  const [storage, setStorage] = useState<Storage | null>(null)
  const [storageError, setStorageError] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [checkedAt, setCheckedAt] = useState<Date | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [healthResult, readyResult, storageResult] = await Promise.allSettled([
        apiClient.get('/health'),
        apiClient.get('/health/ready'),
        apiClient.get('/admin/system-health/storage'),
      ])
      if (healthResult.status === 'fulfilled') {
        setHealth(healthResult.value.data as unknown as Health)
      } else {
        setHealth(null)
        setError(serverMessage(healthResult.reason, 'The backend health check could not be reached.'))
      }
      if (readyResult.status === 'fulfilled') {
        setReadiness(readyResult.value.data as unknown as Readiness)
      } else {
        setReadiness(null)
        if (healthResult.status === 'fulfilled') setError(serverMessage(readyResult.reason, 'The database readiness check could not be reached.'))
      }
      if (storageResult.status === 'fulfilled') {
        setStorage(storageResult.value.data.data as Storage)
        setStorageError('')
      } else {
        setStorage(null)
        setStorageError(serverMessage(storageResult.reason, 'MongoDB storage usage could not be measured.'))
      }
      setCheckedAt(new Date())
    } catch (err) {
      setError(serverMessage(err, 'The backend health checks could not be reached.'))
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { void load() }, [load])

  const integrations = [
    ['Transactional email', health?.wired.email === true, health?.wired.emailReason],
    ['Web push notifications', health?.wired.push === true, null],
    ['AI writing and research', health?.wired.ai === true, null],
    ['Weather provider', health?.wired.weather === true, null],
    ['Google translation', health?.wired.translate === true, null],
    ['Pixabay image fallback', health?.wired.pixabay === true, health?.wired.pixabay === true ? null : 'Set PIXABAY_API_KEY in the backend environment'],
    ['World News API research', health?.wired.worldNews === true, health?.wired.worldNews === true ? null : 'Set WORLD_NEWS_API_KEY in Render'],
    ['Background scheduler', health?.wired.scheduler === true, health?.wired.scheduler === true ? null : 'Set ENABLE_SCHEDULER=true in Render'],
  ] as const

  return (
    <main className="mx-auto max-w-5xl space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-semibold text-blue-700">Platform operations</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-extrabold text-slate-900"><Activity className="h-6 w-6" /> System health</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">Check whether the API is reachable, MongoDB is responding, and key integrations are configured. This page never displays secret values.</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh checks</button>
      </header>

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}<button onClick={() => void load()} className="ml-2 font-bold underline">Retry</button></div>}

      <section className="grid gap-3 sm:grid-cols-2">
        <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-600"><Server className="h-4 w-4" /> API process</div>
          <div className="mt-3"><State ok={!!health} yes="Responding" no={loading ? 'Checking' : 'Unavailable'} /></div>
          <p className="mt-3 break-all text-xs text-slate-500">Commit: {health?.commit || 'Not supplied by hosting provider'}</p>
        </article>
        <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-600"><Database className="h-4 w-4" /> Database readiness</div>
          <div className="mt-3"><State ok={readiness?.database === true} yes="MongoDB ping succeeded" no={loading ? 'Checking' : 'Not ready'} /></div>
          <p className="mt-3 text-xs text-slate-500">Readiness endpoint: /api/health/ready</p>
        </article>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 font-bold text-slate-900"><HardDrive className="h-4 w-4" /> MongoDB storage</h2>
            <p className="mt-1 text-xs text-slate-500">Estimated database allocation, including collection storage and indexes.</p>
          </div>
          {storage && <State ok={storage.remainingPercent > 40} yes="Within 60% storage target" no="60% storage target reached" />}
        </div>
        {storage ? (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Remaining capacity</p>
                <p className="mt-1 text-3xl font-extrabold tabular-nums text-slate-900">{storage.remainingPercent.toFixed(1)}%</p>
              </div>
              <p className="text-sm font-semibold tabular-nums text-slate-700">{storage.usedMB.toFixed(1)} MB used / {storage.capacityMB.toFixed(0)} MB</p>
            </div>
            <div className="h-3 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label="MongoDB storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.max(0, storage.usedPercent))}>
              <div className={`h-full rounded-full transition-all ${storage.usedPercent >= 80 ? 'bg-red-500' : storage.usedPercent >= 60 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, Math.max(0, storage.usedPercent))}%` }} />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">Used</p><p className="mt-1 font-bold tabular-nums text-slate-900">{storage.usedMB.toFixed(1)} MB <span className="text-xs font-semibold text-slate-500">({storage.usedPercent.toFixed(1)}%)</span></p></div>
              <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">Remaining</p><p className="mt-1 font-bold tabular-nums text-slate-900">{storage.remainingMB.toFixed(1)} MB <span className="text-xs font-semibold text-slate-500">({storage.remainingPercent.toFixed(1)}%)</span></p></div>
              <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">Indexes</p><p className="mt-1 font-bold tabular-nums text-slate-900">{storage.indexMB.toFixed(1)} MB</p></div>
            </div>
            <p className="text-xs leading-relaxed text-slate-500">Measured {new Date(storage.measuredAt).toLocaleString()}. Estimate uses MongoDB dbStats storageSize + indexSize. Set MONGODB_STORAGE_LIMIT_MB to match your Atlas cluster's actual storage allowance (default: 512 MB).</p>
          </div>
        ) : (
          <p className="mt-3 text-sm text-amber-800">{loading ? 'Checking MongoDB storage…' : storageError || 'Storage information is not available.'}</p>
        )}
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-4 py-4 sm:px-5">
          <h2 className="font-bold text-slate-900">Integration configuration</h2>
          <p className="mt-1 text-xs text-slate-500">Configured does not guarantee that a provider is currently delivering successfully. Check provider dashboards and logs for delivery status.</p>
        </div>
        <ul className="divide-y divide-slate-100">
          {integrations.map(([name, configured, detail]) => <li key={name} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="min-w-0"><p className="text-sm font-semibold text-slate-800">{name}</p>{detail && <p className="mt-1 break-words text-xs text-slate-500">{detail}</p>}</div>
            <State ok={configured} />
          </li>)}
        </ul>
      </section>

      <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <h2 className="font-bold">Backups are not verified by this page</h2>
        <p className="mt-1 leading-relaxed">A successful database health check is not a backup. Confirm Atlas backup status, retention, and the latest restore drill using the production operations runbook. Never store database exports in the public repository.</p>
        <p className="mt-2 text-xs font-semibold">Last check: {checkedAt ? checkedAt.toLocaleString() : 'Not checked yet'}</p>
      </section>
    </main>
  )
}
