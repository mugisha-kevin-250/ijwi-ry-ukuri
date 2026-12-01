import { useCallback, useEffect, useState } from 'react'
import { Globe2, RefreshCw, ShieldAlert, Eye, Send, CheckCircle2 } from 'lucide-react'
import { adminAPI } from '../../services/api'
type PreviewArticle = { _id: string; title: string; summary: string; content: string; featuredImage?: string; status: string; slug?: string; sources?: Array<{ title?: string; organization?: string; url?: string }> }
import { apiClient, serverMessage } from '../../services/apiClient'

type Lead = { _id: string; articleStatus?: string; title: string; englishTitle?: string; description?: string; englishDescription?: string; imageUrl?: string; link: string; sourceName: string; region: string; language?: string; publishedAt?: string | null; reviewStatus: string }
type Status = { autoApproveEnabled?: boolean; configuredFeeds: number; worldNewsApiConfigured?: boolean; worldNewsApiLastSuccessAt?: string | null; worldNewsApiQuotaLeft?: string | null; worldNewsApiLastError?: string | null; totalLeads: number; unreviewed: number; verified: number; lastFetchedAt?: string | null }

export default function AdminGlobalNewsPage() {
  const [status, setStatus] = useState<Status | null>(null)
  const [items, setItems] = useState<Lead[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [preview, setPreview] = useState<PreviewArticle | null>(null)
  const [workingLead, setWorkingLead] = useState('')
  const [publishing, setPublishing] = useState(false)
  const [categories, setCategories] = useState<Array<{ _id: string; name: string; isActive: boolean; parent: string | null }>>([])
  const [publishCategory, setPublishCategory] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [bulkBusy, setBulkBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const s = await apiClient.get<any>('/global-news/status')
      const nextStatus = s.data as unknown as Status
      const [list, sections] = await Promise.all([
        apiClient.get<any>('/global-news/queue', { page: 1, limit: 50, status: nextStatus.autoApproveEnabled === false ? 'unreviewed' : 'verified' }),
        adminAPI.getSections(),
      ])
      setStatus(nextStatus)
      setItems((list.data as any).items || [])
      setCategories(sections.filter((section) => section.isActive).map((section) => ({ _id: section._id, name: section.name, isActive: section.isActive, parent: section.parent })))
      setSelectedIds((current) => current.filter((id) => ((list.data as any).items || []).some((item: Lead) => item._id === id)))
    } catch (err) { setError(serverMessage(err, 'Could not load the global news desk.')) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const toggleAutoApprove = async () => {
    if (!status || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const enabled = status.autoApproveEnabled === false
      await apiClient.put('/global-news/auto-approve', { enabled })
      setNotice(enabled ? 'Auto-approval enabled. New leads will enter RADAR AI research automatically, not publish automatically.' : 'Auto-approval disabled. New leads will wait for an editor to approve them.')
      await load()
    } catch (err) { setError(serverMessage(err, 'Could not update auto-approval.')) }
    finally { setBusy(false) }
  }

  const createPreview = async (item: Lead) => {
    setWorkingLead(item._id); setError(''); setNotice('')
    try {
      const response = await apiClient.post<any>(`/global-news/${item._id}/review`, { status: 'verified', note: 'Editor requested an AI-generated preview.' })
      const article = (response.data as any).article
      if (!article?._id) throw new Error('The AI did not return an article preview.')
      setPreview(article)
      setNotice('AI preview created. Review the headline, facts, source and image before publishing.')
    } catch (err: any) { setError(err?.response?.data?.message || err?.message || 'Could not create the AI preview.') }
    finally { setWorkingLead('') }
  }

  const publishPreview = async () => {
    if (!preview?._id || publishing) return
    if (!publishCategory) { setError('Choose the category where this story should appear.'); return }
    setPublishing(true); setError('')
    try {
      const response = await apiClient.post<any>('/global-news/bulk-publish', { articleIds: [preview._id], categoryId: publishCategory })
      const result = (response.data as any).results?.[0]
      if (!result?.ok) throw new Error(result?.reason || 'The article could not be published.')
      setNotice('The article is published in ' + (categories.find((category) => category._id === publishCategory)?.name || 'the selected category') + '.')
      setPreview(null)
      await load()
    } catch (err: any) { setError(err?.response?.data?.message || 'Publication was blocked. Check the featured image and required article fields.') }
    finally { setPublishing(false) }
  }

  // One-click publication for an individual fetched lead. The server first
  // creates (or recovers) an original RADAR AI article; the normal article
  // lifecycle then enforces its featured-image and required-field checks.
  const publishLead = async (item: Lead) => {
    if (workingLead || item.articleStatus === 'published') return
    if (!publishCategory) { setError('Choose the category where this story should appear.'); return }
    setWorkingLead(item._id); setError(''); setNotice('')
    let generated: PreviewArticle | null = null
    try {
      const response = await apiClient.post<any>(`/global-news/${item._id}/review`, {
        status: 'verified',
        note: 'Editor selected Publish on this Global News lead. Generate an original RADAR article and publish immediately if it passes the publication checks.',
      })
      generated = (response.data as any).article || null
      if (!generated?._id) throw new Error('RADAR AI did not return an article.')
      if (generated.status === 'published') {
        setNotice('This Global News lead already has a published RADAR article.')
        await load()
        return
      }
      if (!generated.featuredImage) {
        setPreview(generated)
        setNotice('The AI article was created, but publication is blocked until it has a featured image.')
        return
      }
      const published = await apiClient.post<any>('/global-news/bulk-publish', { articleIds: [generated._id], categoryId: publishCategory })
      const result = (published.data as any).results?.[0]
      if (!result?.ok) throw new Error(result?.reason || 'Publication was blocked.')
      setNotice('Published in ' + (categories.find((category) => category._id === publishCategory)?.name || 'the selected category') + ': ' + generated.title)
      await load()
    } catch (err: any) {
      if (generated?._id) setPreview(generated)
      setError(err?.response?.data?.message || err?.message || 'Could not publish this lead. The article may need an image or editorial corrections.')
    } finally {
      setWorkingLead('')
    }
  }

  const toggleSelected = (id: string, checked: boolean) => setSelectedIds((current) => checked ? [...new Set([...current, id])] : current.filter((value) => value !== id))

  const publishSelected = async () => {
    if (bulkBusy || !selectedIds.length) return
    if (!publishCategory) { setError('Choose a destination category before bulk publishing.'); return }
    setBulkBusy(true); setError(''); setNotice('')
    const articleIds: string[] = []
    const failures: string[] = []
    try {
      for (const id of selectedIds) {
        const lead = items.find((item) => item._id === id)
        if (!lead || lead.articleStatus === 'published') continue
        try {
          const response = await apiClient.post<any>('/global-news/' + id + '/review', { status: 'verified', note: 'Selected for category-aware bulk publication by the Global News editor.' })
          const article = (response.data as any).article
          if (!article?._id) throw new Error('RADAR AI did not return an article.')
          articleIds.push(article._id)
        } catch (error: any) { failures.push((lead.englishTitle || lead.title || id) + ': ' + (error?.response?.data?.message || error?.message || 'Draft generation failed')) }
      }
      if (articleIds.length) {
        const response = await apiClient.post<any>('/global-news/bulk-publish', { articleIds, categoryId: publishCategory })
        const results = (response.data as any).results || []
        const publishedCount = results.filter((item: any) => item.ok && !item.alreadyPublished).length
        failures.push(...results.filter((item: any) => !item.ok).map((item: any) => (item.title || item.articleId) + ': ' + item.reason))
        setNotice(publishedCount + ' of ' + selectedIds.length + ' selected leads published in ' + (categories.find((category) => category._id === publishCategory)?.name || 'the selected category') + '.')
      } else setNotice('No selected leads produced a publishable RADAR article.')
      if (failures.length) setError(failures.slice(0, 5).join(' · '))
      setSelectedIds([])
      await load()
    } catch (error: any) { setError(error?.response?.data?.message || error?.message || 'Bulk publication failed.') }
    finally { setBulkBusy(false) }
  }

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
          <p className="mt-1 max-w-2xl text-sm text-slate-500">Control whether fetched international leads are automatically approved for RADAR AI research. Approval never publishes a feed headline: Auto Manage must still create original reporting and pass independent-source, editorial and image checks. High-impact or insufficiently verified stories remain held for an editor.</p>
        </div>
        <div className="flex flex-wrap gap-2"><button type="button" onClick={() => void toggleAutoApprove()} disabled={busy || loading} className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50 ${status?.autoApproveEnabled === false ? 'bg-slate-700 hover:bg-slate-800' : 'bg-emerald-600 hover:bg-emerald-700'}`}><CheckCircle2 className="h-4 w-4" /> Auto-approve: {status?.autoApproveEnabled === false ? 'OFF' : 'ON'}</button><button onClick={() => void refresh()} disabled={busy || loading} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} /> Refresh international news</button></div>
      </header>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      {preview && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="global-preview-title"><section className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-7"><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-wide text-blue-700">RADAR AI · Preview</p><h2 id="global-preview-title" className="mt-1 text-xl font-extrabold text-slate-900">Review before publishing</h2></div><button type="button" onClick={() => setPreview(null)} className="rounded-lg px-3 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100">Close</button></div>{preview.featuredImage && <img src={preview.featuredImage} alt="" className="mt-4 max-h-64 w-full rounded-xl object-cover" />}<h3 className="mt-4 text-2xl font-black text-slate-900">{preview.title}</h3><p className="mt-2 text-base text-slate-600">{preview.summary}</p><div className="prose prose-slate mt-5 max-w-none whitespace-pre-wrap text-sm leading-7">{preview.content}</div>{preview.sources?.length ? <div className="mt-5 rounded-lg bg-slate-50 p-3 text-xs"><p className="font-bold text-slate-700">Research source</p>{preview.sources.map((source, index) => <a key={source.url || index} href={source.url} target="_blank" rel="noopener noreferrer" className="mt-1 block break-all text-blue-700 underline">{source.organization || source.title || source.url}</a>)}</div> : null}<div className="mt-6 flex flex-wrap gap-2 border-t border-slate-100 pt-5"><button type="button" onClick={() => void publishPreview()} disabled={publishing || !preview.featuredImage} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"><Send className="h-4 w-4" />{publishing ? 'Publishing…' : 'Publish immediately'}</button><button type="button" onClick={() => setPreview(null)} className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700">Keep as draft / close</button></div>{!preview.featuredImage && <p className="mt-2 text-xs text-amber-700">A featured image is required before publication. Add one in the AI Writer editor, then publish.</p>}</section></div>}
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
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-5"><div><h2 className="font-bold text-slate-900">Publish selected leads</h2><p className="mt-1 text-xs text-slate-500">Choose a destination category, select multiple leads, and publish original RADAR articles together.</p></div><div className="flex flex-wrap items-center gap-2"><select aria-label="Destination category" value={publishCategory} onChange={(event) => setPublishCategory(event.target.value)} className="min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm"><option value="">Choose category…</option>{categories.filter((category) => !category.parent).map((category) => <option key={category._id} value={category._id}>{category.name}</option>)}</select><button type="button" onClick={() => void publishSelected()} disabled={bulkBusy || !selectedIds.length || !publishCategory} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"><Send className="h-4 w-4" />{bulkBusy ? 'Publishing…' : 'Publish selected (' + selectedIds.length + ')'}</button></div></div>
        <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-2 text-xs"><input type="checkbox" aria-label="Select all visible leads" checked={items.filter((item) => item.articleStatus !== 'published').length > 0 && items.filter((item) => item.articleStatus !== 'published').every((item) => selectedIds.includes(item._id))} onChange={(event) => setSelectedIds(event.target.checked ? items.filter((item) => item.articleStatus !== 'published').map((item) => item._id) : [])} /><span className="font-semibold text-slate-600">Select all unpublished leads on this page</span></div>
        <div className="border-b border-slate-100 px-4 py-4 sm:px-5"><h2 className="font-bold text-slate-900">{status?.autoApproveEnabled === false ? 'Leads awaiting approval' : 'Auto-approved international leads'}</h2><p className="mt-1 text-xs text-slate-500">When enabled, fetched leads enter the AI research queue automatically. This is not article publication: RADAR Auto Manage still checks independent sources, article quality and featured images before it can publish original reporting. Rejected leads are not automatically approved again.</p></div>
        {loading ? <div className="space-y-3 p-5">{[1,2,3].map((x) => <div key={x} className="h-20 animate-pulse rounded-lg bg-slate-100" />)}</div> : !items.length ? <div className="p-10 text-center text-sm text-slate-500">No leads are available in this queue yet. Refresh international news to fetch new leads.</div> : <ul className="divide-y divide-slate-100">{items.map((item) => <li key={item._id} className="flex min-w-0 flex-col gap-3 p-4 sm:p-5"><div className="flex items-start gap-3"><input type="checkbox" aria-label={"Select " + item.title} checked={selectedIds.includes(item._id)} disabled={item.articleStatus === 'published' || bulkBusy} onChange={(event) => toggleSelected(item._id, event.target.checked)} className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600" /><div className="min-w-0 flex-1"><p className="text-xs font-bold uppercase tracking-wide text-blue-700">{item.sourceName} · {item.region} · {status?.autoApproveEnabled === false ? 'Awaiting approval' : 'Auto-approved for AI'} · Source language: {(item.language || 'unknown').toUpperCase()}</p><h3 className="mt-1 break-words font-semibold leading-snug text-slate-900">{item.englishTitle || item.title}</h3>{item.englishTitle && item.englishTitle !== item.title && <p className="mt-1 text-xs text-slate-400">Original: {item.title}</p>}
            {(item.englishDescription || item.description) && <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-slate-600">{item.englishDescription || item.description}</p>}
            {item.imageUrl && <img src={item.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="mt-3 h-28 w-44 rounded-lg object-cover" />}
            <div className="mt-3 flex flex-wrap items-center gap-3"><a href={item.link} target="_blank" rel="noopener noreferrer" className="break-all text-xs text-blue-700 underline">Open publisher source</a>{item.articleStatus === 'published' ? <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> Published</span> : <><button type="button" onClick={() => void createPreview(item)} disabled={Boolean(workingLead)} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"><Eye className="h-3.5 w-3.5" />{workingLead === item._id ? 'Generating…' : 'Create AI preview'}</button><button type="button" onClick={() => void publishLead(item)} disabled={Boolean(workingLead)} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"><Send className="h-3.5 w-3.5" />{workingLead === item._id ? 'Working…' : 'Publish'}</button></>}</div></div></div></li>)}</ul>}
      </section>
    </div>
  )
}
