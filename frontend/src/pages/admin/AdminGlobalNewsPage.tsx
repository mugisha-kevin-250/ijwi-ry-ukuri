import { useCallback, useEffect, useState } from 'react'
import { Globe2, RefreshCw, ShieldAlert } from 'lucide-react'
import { apiClient, serverMessage } from '../../services/apiClient'

type Lead = { _id: string; title: string; englishTitle?: string; description?: string; englishDescription?: string; imageUrl?: string; link: string; sourceName: string; region: string; language?: string; publishedAt?: string | null; reviewStatus: string }
type Status = { configuredFeeds: number; worldNewsApiConfigured?: boolean; worldNewsApiLastSuccessAt?: string | null; worldNewsApiQuotaLeft?: string | null; worldNewsApiLastError?: string | null; totalLeads: number; unreviewed: number; verified: number; lastFetchedAt?: string | null }

export default function AdminGlobalNewsPage() {
  const [status, setStatus] = useState<Status | null>(null)
  const [items, setItems] = useState<Lead[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const [s, list] = await Promise.all([
        apiClient.get<any>('/global-news/status'),
        apiClient.get<any>('/global-news/queue', { page: 1, limit: 50, status: 'verified' }),
      ])
      setStatus(s.data as unknown as Status)
      setItems((list.data as any).items || [])
    } catch (err) { setError(serverMessage(err, 'Could not load the global news desk.')) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const refresh = async () => {
    setBusy(true); setNotice(''); setError('')
    try {
      const response = await apiClient.post<any>('/global-news/refresh', {})
      const result = (response.data as any).result || {}
      const api = result.worldNewsApi || {};
      setNotice(`News refresh finished: ${result.fetched || 0} headlines read, ${result.saved || 0} new leads saved, ${result.autoApprovedExisting || 0} existing leads auto-approved, ${result.failed || 0} source errors.${api.skipped && api.configured ? ' World News API is waiting for its quota-safe refresh window.' : api.error ? ` World News API: ${api.error}.` : api.configured ? ' World News API checked successfully.' : ' World News API is not configured.'}`)
      await load()
    } catch (err) { setError(serverMessage(err, 'The feed refresh could not complete.')) }
    finally { setBusy(false) }
  }


  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-semibold text-blue-700">International desk</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-extrabold text-slate-900"><Globe2 className="h-6 w-6" /> Global news intelligence</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">Fetched international leads are automatically approved for RADAR AI research. This does not publish a feed headline: Auto Manage must still create original reporting and pass independent-source, editorial and image checks. High-impact or insufficiently verified stories remain held for an editor.</p>
        </div>
        <button onClick={() => void refresh()} disabled={busy || loading} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} /> Refresh international news</button>
      </header>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"><p>{notice}</p></div>}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['World News API', status ? (status.worldNewsApiConfigured ? 'Configured' : 'Not configured') : '—'],
          ['RSS / Atom feeds', status?.configuredFeeds ?? '—'],
          ['Collected leads', status?.totalLeads ?? '—'],
          ['Awaiting review', status?.unreviewed ?? '—'],
          ['Auto-approved for AI', status?.verified ?? '—'],
        ].map(([label, value]) => <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-2 text-2xl font-black text-slate-900">{value}</p></div>)}
      </section>
      {!loading && status && !status.worldNewsApiConfigured && !status.configuredFeeds && <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><ShieldAlert className="h-5 w-5 shrink-0" /><p>No international news source is configured. Add <code>WORLD_NEWS_API_KEY</code> to the backend environment to enable World News API, or optionally configure <code>WORLD_NEWS_FEEDS</code> with permitted HTTPS RSS/Atom feeds. Keep API keys on the backend only, never in frontend code or GitHub.</p></div>}
      {status?.worldNewsApiConfigured && status.worldNewsApiLastError && <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">World News API reported: <strong>{status.worldNewsApiLastError}</strong>. Check the backend service logs and API quota/key configuration.</div>}
      {status?.worldNewsApiConfigured && <p className="text-xs text-slate-500">World News API last successful sync: {status.worldNewsApiLastSuccessAt ? new Date(status.worldNewsApiLastSuccessAt).toLocaleString() : 'Not yet synced'}{status.worldNewsApiQuotaLeft ? ` · Quota remaining: ${status.worldNewsApiQuotaLeft}` : ''}</p>}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-4 py-4 sm:px-5"><h2 className="font-bold text-slate-900">Auto-approved international leads</h2><p className="mt-1 text-xs text-slate-500">Every fetched international lead is automatically approved for AI research. This is not article publication: RADAR Auto Manage still checks independent sources, article quality and featured images before it can publish original reporting. Rejected leads are not automatically approved again.</p></div>
        {loading ? <div className="space-y-3 p-5">{[1,2,3].map((x) => <div key={x} className="h-20 animate-pulse rounded-lg bg-slate-100" />)}</div> : !items.length ? <div className="p-10 text-center text-sm text-slate-500">No auto-approved leads are available yet. Refresh international news to fetch new leads.</div> : <ul className="divide-y divide-slate-100">{items.map((item) => <li key={item._id} className="flex min-w-0 flex-col gap-3 p-4 sm:p-5"><div className="min-w-0"><p className="text-xs font-bold uppercase tracking-wide text-blue-700">{item.sourceName} · {item.region} · Auto-approved for AI · Source language: {(item.language || 'unknown').toUpperCase()}</p><h3 className="mt-1 break-words font-semibold leading-snug text-slate-900">{item.englishTitle || item.title}</h3>{item.englishTitle && item.englishTitle !== item.title && <p className="mt-1 text-xs text-slate-400">Original: {item.title}</p>}
            {(item.englishDescription || item.description) && <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-slate-600">{item.englishDescription || item.description}</p>}
            {item.imageUrl && <img src={item.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="mt-3 h-28 w-44 rounded-lg object-cover" />}
            <a href={item.link} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block break-all text-xs text-blue-700 underline">Open publisher source</a></div></li>)}</ul>}
      </section>
    </div>
  )
}
