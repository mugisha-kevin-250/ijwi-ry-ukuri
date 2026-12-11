import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Activity, CalendarDays, CheckCircle2, ClipboardList, FileText, Image, Megaphone, Mic2, Plus, RefreshCw, Search, Send, ShieldCheck, Users, Video } from 'lucide-react'
import { apiClient } from '../../services/apiClient'
import { useAuth } from '../../context/AuthContext'

type Kind = 'calendar' | 'source_note' | 'correction' | 'breaking_coverage' | 'live_update' | 'investigation' | 'media_asset' | 'podcast_episode' | 'social_post' | 'newsletter_campaign' | 'newsroom_message' | 'reader_alert'
type WorkspaceItem = {
  _id: string; kind: Kind; title: string; body?: string; status: string; priority: string; desk?: string
  dueAt?: string | null; sourceUrl?: string; mediaUrl?: string; updatedAt: string
  assignedTo?: { fullName?: string; username?: string } | null
  createdBy?: { fullName?: string; username?: string }
}
const DESKS: { kind: Kind; label: string; description: string; icon: typeof CalendarDays }[] = [
  { kind: 'calendar', label: 'Editorial calendar', description: 'Plan coverage, deadlines and embargoes.', icon: CalendarDays },
  { kind: 'source_note', label: 'Research & sources', description: 'Store evidence, source notes and verification leads.', icon: Search },
  { kind: 'correction', label: 'Corrections desk', description: 'Track public corrections and follow-up actions.', icon: ShieldCheck },
  { kind: 'breaking_coverage', label: 'Breaking coverage', description: 'Coordinate urgent coverage and expiry reviews.', icon: Activity },
  { kind: 'live_update', label: 'Live coverage', description: 'Coordinate live blogs, events and field updates.', icon: Video },
  { kind: 'investigation', label: 'Investigations', description: 'Organise long-form investigations and evidence.', icon: FileText },
  { kind: 'media_asset', label: 'Media library', description: 'Track media assets, rights and production tasks.', icon: Image },
  { kind: 'podcast_episode', label: 'Podcast & radio', description: 'Plan episodes, recordings and releases.', icon: Mic2 },
  { kind: 'social_post', label: 'Social distribution', description: 'Prepare and review social publishing tasks.', icon: Send },
  { kind: 'newsletter_campaign', label: 'Newsletter campaigns', description: 'Plan newsletter editions and campaigns.', icon: Megaphone },
  { kind: 'newsroom_message', label: 'Newsroom coordination', description: 'Keep internal editorial follow-ups in one place.', icon: Users },
  { kind: 'reader_alert', label: 'Reader alerts', description: 'Prepare topic and breaking-news alert tasks.', icon: CheckCircle2 },
]
const STATUSES = ['idea', 'planned', 'in_progress', 'needs_review', 'approved', 'scheduled', 'published', 'completed', 'blocked', 'archived']
const label = (value: string) => value.replace(/_/g, ' ').replace(/\b\w/g, (x) => x.toUpperCase())
const localInput = (date: Date) => { const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000); return local.toISOString().slice(0, 16) }

export default function AdminNewsroomWorkspacePage() {
  const { user } = useAuth()
  const [kind, setKind] = useState<Kind>('calendar')
  const [items, setItems] = useState<WorkspaceItem[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [priority, setPriority] = useState('normal')
  const [dueAt, setDueAt] = useState(() => localInput(new Date(Date.now() + 86400000)))
  const [sourceUrl, setSourceUrl] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [priorityFilter, setPriorityFilter] = useState('all')
  const [sortOrder, setSortOrder] = useState('recent')
  const activeDesk = DESKS.find((desk) => desk.kind === kind)!

  // Filters operate on the records returned by the API; no sample counts or
  // client-created records are presented as newsroom activity.
  const visibleItems = useMemo(() => {
    const now = Date.now()
    const isClosed = (status: string) => ['published', 'completed', 'archived'].includes(status)
    return items
      .filter((item) => {
        if (priorityFilter !== 'all' && item.priority !== priorityFilter) return false
        if (statusFilter === 'attention' && !['needs_review', 'blocked'].includes(item.status)) return false
        if (statusFilter === 'overdue') return Boolean(item.dueAt && new Date(item.dueAt).getTime() < now && !isClosed(item.status))
        if (statusFilter !== 'all' && statusFilter !== 'attention' && statusFilter !== 'overdue' && item.status !== statusFilter) return false
        return true
      })
      .sort((a, b) => {
        if (sortOrder === 'deadline') return (a.dueAt ? new Date(a.dueAt).getTime() : Infinity) - (b.dueAt ? new Date(b.dueAt).getTime() : Infinity)
        if (sortOrder === 'priority') {
          const rank: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 }
          return (rank[a.priority] ?? 4) - (rank[b.priority] ?? 4)
        }
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      })
  }, [items, priorityFilter, sortOrder, statusFilter])

  const deskStats = useMemo(() => {
    const now = Date.now()
    const open = items.filter((item) => !['published', 'completed', 'archived'].includes(item.status))
    return {
      total: items.length,
      attention: items.filter((item) => ['needs_review', 'blocked'].includes(item.status)).length,
      urgent: items.filter((item) => item.priority === 'urgent' && !['published', 'completed', 'archived'].includes(item.status)).length,
      overdue: open.filter((item) => item.dueAt && new Date(item.dueAt).getTime() < now).length,
    }
  }, [items])

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const response = await apiClient.get('/newsroom-workspace', { params: { kind, search: search || undefined, limit: 50 } })
      const payload = (response.data as any)?.data
      setItems(Array.isArray(payload?.items) ? payload.items : [])
    } catch (err: any) {
      setError(err?.response?.data?.message || 'This desk could not be loaded. Check your staff permissions and connection.')
      setItems([])
    } finally { setLoading(false) }
  }, [kind, search])

  useEffect(() => { void load() }, [load])

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError(''); setNotice('')
    try {
      await apiClient.post('/newsroom-workspace', {
        kind, title, body, priority, dueAt: dueAt ? new Date(dueAt).toISOString() : null,
        sourceUrl: sourceUrl || undefined,
      })
      setTitle(''); setBody(''); setSourceUrl(''); setShowForm(false)
      setNotice('Record created and saved to the newsroom database.')
      await load()
    } catch (err: any) {
      setError(err?.response?.data?.message || 'The newsroom record could not be saved.')
    } finally { setSaving(false) }
  }

  const changeStatus = async (item: WorkspaceItem, status: string) => {
    setError(''); setNotice('')
    try {
      await apiClient.put(`/newsroom-workspace/${item._id}/status`, { status })
      setNotice(`“${item.title}” moved to ${label(status)}.`)
      await load()
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Status could not be updated.')
    }
  }

  const Icon = activeDesk.icon
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-700">RADAR · newsroom operations</p>
          <h1 className="mt-1 text-3xl font-black tracking-tight text-slate-950 dark:text-white">Newsroom operations centre</h1>
          <p className="mt-2 max-w-3xl text-sm text-slate-600 dark:text-slate-300">Coordinate editorial planning, research, investigations, live coverage, media production and distribution. Every record is stored in MongoDB and changes are written to the audit trail.</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </header>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Current desk activity">
        {[
          { label: 'Records in this desk', count: deskStats.total, text: 'Live records returned by the newsroom API', icon: ClipboardList, tone: 'text-blue-600' },
          { label: 'Needs attention', count: deskStats.attention, text: 'Waiting for review or blocked', icon: ShieldCheck, tone: 'text-amber-600' },
          { label: 'Urgent open work', count: deskStats.urgent, text: 'Urgent items not yet completed', icon: Activity, tone: 'text-rose-600' },
          { label: 'Overdue', count: deskStats.overdue, text: 'Open items past their deadline', icon: CalendarDays, tone: 'text-orange-600' },
        ].map((card) => {
          const CardIcon = card.icon
          return <div key={card.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between"><span className="text-sm font-semibold text-slate-600 dark:text-slate-300">{card.label}</span><CardIcon className={`h-5 w-5 ${card.tone}`} /></div>
            <div className="mt-3 text-3xl font-black text-slate-950 dark:text-white">{loading ? '—' : card.count.toLocaleString()}</div>
            <p className="mt-1 text-xs text-slate-500">{card.text}</p>
          </div>
        })}
      </section>

      <div className="grid gap-5 lg:grid-cols-[250px_minmax(0,1fr)]">
        <aside className="rounded-2xl border border-slate-200 bg-white p-2 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <p className="px-3 pb-2 pt-3 text-xs font-bold uppercase tracking-wider text-slate-400">Departments</p>
          <nav className="grid grid-cols-2 gap-1 lg:grid-cols-1" aria-label="Newsroom departments">
            {DESKS.map((desk) => {
              const DeskIcon = desk.icon
              return <button key={desk.kind} type="button" onClick={() => { setKind(desk.kind); setShowForm(false); setNotice('') }} className={`flex min-w-0 items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition ${kind === desk.kind ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>
                <DeskIcon className="h-4 w-4 shrink-0" /><span className="truncate">{desk.label}</span>
              </button>
            })}
          </nav>
        </aside>

        <section className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex min-w-0 items-start gap-3">
              <div className="rounded-xl bg-blue-50 p-3 text-blue-700 dark:bg-blue-950 dark:text-blue-300"><Icon className="h-6 w-6" /></div>
              <div><h2 className="text-xl font-extrabold text-slate-950 dark:text-white">{activeDesk.label}</h2><p className="mt-1 text-sm text-slate-500">{activeDesk.description}</p></div>
            </div>
            <button type="button" onClick={() => setShowForm((value) => !value)} className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-800"><Plus className="h-4 w-4" /> New record</button>
          </div>

          {showForm && <form onSubmit={create} className="space-y-3 rounded-2xl border border-blue-200 bg-blue-50/60 p-5 dark:border-blue-900 dark:bg-blue-950/20">
            <h3 className="font-bold text-slate-900 dark:text-white">Create {activeDesk.label.toLowerCase()} record</h3>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200">Title<input required maxLength={180} value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" placeholder="What needs to happen?" /></label>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200">Brief / details<textarea rows={4} maxLength={12000} value={body} onChange={(e) => setBody(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" placeholder="Context, instructions, evidence or production notes..." /></label>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm font-semibold text-slate-700 dark:text-slate-200">Priority<select value={priority} onChange={(e) => setPriority(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
              <label className="text-sm font-semibold text-slate-700 dark:text-slate-200">Deadline<input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950" /></label>
              <label className="text-sm font-semibold text-slate-700 dark:text-slate-200">Source / reference URL<input type="url" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950" placeholder="https://" /></label>
            </div>
            <div className="flex flex-wrap justify-end gap-2"><button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200">Cancel</button><button disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"><Plus className="h-4 w-4" />{saving ? 'Saving…' : 'Save record'}</button></div>
          </form>}

          {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
          {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h3 className="font-bold text-slate-900 dark:text-white">Desk records</h3><p className="text-xs text-slate-500">Search, prioritise and review the records returned for this department.</p></div>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{visibleItems.length} of {items.length}</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <input aria-label="Search records" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search this desk…" className="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900" />
              <select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900">
                <option value="all">All statuses</option><option value="attention">Needs attention</option><option value="overdue">Overdue</option>{STATUSES.map((status) => <option key={status} value={status}>{label(status)}</option>)}
              </select>
              <select aria-label="Filter by priority" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900">
                <option value="all">All priorities</option><option value="urgent">Urgent</option><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option>
              </select>
              <select aria-label="Sort records" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900">
                <option value="recent">Recently updated</option><option value="deadline">Nearest deadline</option><option value="priority">Highest priority</option>
              </select>
            </div>
          </div>
          {loading ? <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">Loading newsroom records…</div> :
            items.length === 0 ? <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900"><ClipboardList className="mx-auto h-8 w-8 text-slate-400" /><p className="mt-3 font-semibold text-slate-800 dark:text-white">No records in this desk yet</p><p className="mt-1 text-sm text-slate-500">Create the first item to start coordinating this department.</p></div> :
            visibleItems.length === 0 ? <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900"><Search className="mx-auto h-8 w-8 text-slate-400" /><p className="mt-3 font-semibold text-slate-800 dark:text-white">No matching records</p><p className="mt-1 text-sm text-slate-500">Try another search or clear one of the filters.</p><button type="button" onClick={() => { setSearch(''); setStatusFilter('all'); setPriorityFilter('all'); setSortOrder('recent') }} className="mt-3 text-sm font-bold text-blue-700 hover:underline">Clear filters</button></div> :
            <div className="space-y-3">{visibleItems.map((item) => <article key={item._id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h4 className="font-bold text-slate-900 dark:text-white">{item.title}</h4><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${item.priority === 'urgent' ? 'bg-rose-100 text-rose-800' : item.priority === 'high' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700'}`}>{label(item.priority)}</span></div><p className="mt-2 whitespace-pre-wrap text-sm text-slate-600 dark:text-slate-300">{item.body || 'No additional details.'}</p><div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500"><span>Updated {new Date(item.updatedAt).toLocaleString()}</span>{item.dueAt && <span>Due {new Date(item.dueAt).toLocaleString()}</span>}{item.assignedTo && <span>Assigned: {item.assignedTo.fullName || item.assignedTo.username}</span>}{item.sourceUrl && <a href={item.sourceUrl} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 underline">Open source</a>}</div></div>
                <select aria-label={`Status for ${item.title}`} value={item.status} onChange={(e) => void changeStatus(item, e.target.value)} className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">{STATUSES.map((status) => <option key={status} value={status}>{label(status)}</option>)}</select>
              </div>
            </article>)}</div>
          }
        </section>
      </div>
      <p className="text-xs text-slate-500">Signed in as {user?.fullName || user?.username || 'staff'}. Desk actions are checked again by the API; the interface does not grant permissions.</p>
    </div>
  )
}
