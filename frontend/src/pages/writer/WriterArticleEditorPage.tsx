import { useEffect, useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import { toast } from 'react-toastify'
import { writerAPI, publicAPI, type VerifiedPhoto } from '../../services/api'
import { uploadImage } from '../../services/apiClient'
import MediaImage from '../../components/common/MediaImage'
import StoryVideoField from '../../components/writers/StoryVideoField'
import StoryMediaField from '../../components/writers/StoryMediaField'
import { useI18n } from '../../context/I18nContext'
import type { ArticleSource, Category, StoryMedia } from '../../types'
import { canonicalCategoryId, categoryLabel, resolveCategories } from '../../data/categoryVisuals'

export default function WriterArticleEditorPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { t } = useI18n()
  const [categories, setCategories] = useState<Category[]>([])
  const [form, setForm] = useState({
    title: '',
    summary: '',
    metaDescription: '',
    content: '',
    category: '',
    featuredImage: '',
    // Two lines about the photograph, and the writer is the one who has it:
    // what it shows, and whose picture it is.
    imageCredit: '',
    imageCaption: '',
    imageSourceUrl: '',
    // The clip for this story: a link the video already lives behind, or the
    // file itself. Kept as one address in the form; the server decides what the
    // reader's page is allowed to load.
    videoUrl: '',
    tags: ''
  })
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [imageFileName, setImageFileName] = useState('')
  const [commonsQuery, setCommonsQuery] = useState('')
  const [commonsPhotos, setCommonsPhotos] = useState<VerifiedPhoto[]>([])
  const [commonsBusy, setCommonsBusy] = useState(false)
  const [commonsError, setCommonsError] = useState('')
  // Everything after the picture at the top. Kept apart from `form` because it
  // is a list the author adds to and takes away from, not a line they type.
  const [media, setMedia] = useState<StoryMedia[]>([])

  // Two things the desk reads alongside the copy: what the story stands on, and
  // what the writer changed. A source is filed with its own request rather than
  // with the story, so it exists the moment it is named; the note travels with a
  // save and is what the review desk sees next to the version it replaces.
  const [status, setStatus] = useState('')
  const [editNote, setEditNote] = useState('')
  const [sources, setSources] = useState<ArticleSource[]>([])
  const [sourceForm, setSourceForm] = useState({
    title: '',
    organization: '',
    url: '',
    type: 'link',
    quote: '',
    accessedAt: ''
  })
  const [sourceBusy, setSourceBusy] = useState('')
  const [sourceError, setSourceError] = useState('')
  const [sourceNotice, setSourceNotice] = useState('')

  useEffect(() => {
    publicAPI.getCategories().then((res:any) => {
      const data = res.data.data
      if (Array.isArray(data)) setCategories(data)
      else if (data?.categories) setCategories(data.categories)
    }).catch(()=>{})
    if (id) {
      writerAPI.getArticle(id).then((res:any) => {
        const article = res.data.data?.article || res.data.data
        if (article) {
          setForm({
            title: article.title || '',
            summary: article.summary || '',
            metaDescription: article.metaDescription || '',
            content: article.content || '',
            category: article.category?._id || article.category || '',
            featuredImage: article.featuredImage || '',
            imageCredit: article.imageCredit || '',
            imageCaption: article.imageCaption || '',
            imageSourceUrl: article.imageSourceUrl || '',
            videoUrl: article.videoUrl || '',
            tags: (article.tags || []).join(', ')
          })
          setStatus(article.status || '')
          setMedia(Array.isArray(article.media) ? article.media : [])
          setSources(Array.isArray(article.sources) ? article.sources : [])
          if (article.featuredImage) {
            const parts = article.featuredImage.split('/')
            setImageFileName(parts[parts.length - 1] || '')
          }
        }
      }).catch(()=>{})
    }
  }, [id])

  // The database keeps some sections twice, once in English and once in
  // Kinyarwanda. Writers pick the canonical copy so a story never lands in a
  // duplicate, and an old story opened for editing is moved on save.
  const sections = useMemo(() => resolveCategories(categories), [categories])
  const contentWords = form.content.replace(/<[^>]*>/g, ' ').trim().split(/\s+/).filter(Boolean).length
  const searchDescription = form.metaDescription.trim() || form.summary.trim()
  const qualityChecks = [
    { label: 'Specific headline (30–75 characters)', done: form.title.trim().length >= 30 && form.title.trim().length <= 75 },
    { label: 'Useful search description (120–170 characters)', done: searchDescription.length >= 120 && searchDescription.length <= 170 },
    { label: 'Detailed article body (250+ words)', done: contentWords >= 250 },
    { label: 'Relevant topic tags (2 or more)', done: form.tags.split(',').map((tag) => tag.trim()).filter(Boolean).length >= 2 },
    { label: 'Featured image selected', done: Boolean(form.featuredImage) },
    { label: 'At least one source recorded', done: sources.length > 0 },
  ]
  const completedQualityChecks = qualityChecks.filter((item) => item.done).length

  useEffect(() => {
    if (!categories.length || !form.category) return
    setForm((f: any) => {
      const canonical = canonicalCategoryId(categories, f.category)
      return canonical === f.category ? f : { ...f, category: canonical }
    })
  }, [categories, form.category])

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setImageFileName(file.name)
    setUploading(true)
    setError('')
    try {
      const url = await uploadImage(file)
      setForm((f: any) => ({ ...f, featuredImage: url }))
    } catch (err: any) {
      console.error(err)
      setError(err.message || 'Failed to upload image')
    } finally {
      setUploading(false)
    }
  }

  const searchCommons = async () => {
    if (commonsQuery.trim().length < 4) { setCommonsError('Enter a topic with at least four characters.'); return }
    setCommonsBusy(true); setCommonsError('')
    try {
      const result = await writerAPI.searchCommonsPhotos(commonsQuery.trim())
      setCommonsPhotos(result.photos)
      if (!result.photos.length) setCommonsError(result.note || 'No suitable Wikimedia Commons image was found.')
    } catch (err: any) { setCommonsError(err?.response?.data?.message || 'Wikimedia Commons could not be searched.') }
    finally { setCommonsBusy(false) }
  }

  const chooseCommonsPhoto = (photo: VerifiedPhoto) => {
    setForm((f: any) => ({ ...f, featuredImage: photo.url, imageCredit: photo.credit || 'Wikimedia Commons contributor', imageCaption: photo.why || f.title, imageSourceUrl: photo.pageUrl || photo.originalUrl || photo.url }))
    setImageFileName('Wikimedia Commons')
  }

  const handleRemoveImage = () => {
    setForm((f: any) => ({ ...f, featuredImage: '', imageSourceUrl: '', imageCredit: '', imageCaption: '' }))
    setImageFileName('')
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const payload = {
        title: form.title,
        summary: form.summary,
        metaDescription: form.metaDescription.trim(),
        content: form.content,
        category: form.category,
        featuredImage: form.featuredImage,
        // A credit without a picture credits nothing, so the lines travel with
        // the image they describe and are cleared when it is removed.
        imageCredit: form.featuredImage ? form.imageCredit.trim() : '',
        imageCaption: form.featuredImage ? form.imageCaption.trim() : '',
        imageSourceUrl: form.featuredImage ? form.imageSourceUrl.trim() : '',
        videoUrl: form.videoUrl.trim(),
        // The list is sent whole every time: the author edits it in place, and
        // the server reads it as one statement of what the story carries.
        media,
        tags: form.tags.split(',').map((t:any) => t.trim()).filter(Boolean),
        // Only the desk's earlier copy is recorded, and this says what the new
        // one fixes. A draft has no published version to answer for.
        editNote: editNote.trim() || undefined
      }
      let publishRefusal = ''
      if (id) {
        await writerAPI.updateArticle(id, payload)
        try {
          await writerAPI.publishArticle(id)
        } catch (err: any) {
          // The story saved either way, so the writer is told the real reason it
          // did not go live rather than a generic failure.
          publishRefusal = err?.response?.data?.message || t('writer.publishFailed')
        }
      } else {
        const res = await writerAPI.createArticle(payload)
        const article = ((res.data.data as any)?.article ?? res.data.data) as { _id?: string } | undefined
        if (article?._id) {
          try {
            await writerAPI.publishArticle(article._id)
          } catch (err: any) {
            publishRefusal = err?.response?.data?.message || t('writer.publishFailed')
          }
        }
      }
      if (publishRefusal) {
        setError(publishRefusal)
        toast.warn(publishRefusal)
        navigate('/writer/articles')
      } else {
        toast.success(id ? t('writer.editArticle') : t('writer.save'))
        navigate('/writer/dashboard')
      }
    } catch (err: any) {
      console.error(err)
      const message = err.response?.data?.message || t('writer.saveFailed')
      setError(message)
      toast.error(message)
    } finally {
      setLoading(false)
    }
  }

  const addSource = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!id) return
    setSourceBusy('add')
    setSourceError('')
    setSourceNotice('')
    try {
      const res = await writerAPI.addSource(id, {
        title: sourceForm.title.trim(),
        organization: sourceForm.organization.trim(),
        url: sourceForm.url.trim(),
        type: sourceForm.type as ArticleSource['type'],
        quote: sourceForm.quote.trim(),
        accessedAt: sourceForm.accessedAt || undefined,
      })
      setSources((res.data.data as any)?.sources || [])
      setSourceForm({ title: '', organization: '', url: '', type: 'link', quote: '', accessedAt: '' })
      setSourceNotice(t('writer.sourceAdded'))
    } catch (err: any) {
      // The API answers with the sentence a writer can act on - no address and
      // no name, or the twenty-source ceiling - so that is what goes on screen.
      setSourceError(err?.response?.data?.message || t('writer.sourceAddFailed'))
    } finally {
      setSourceBusy('')
    }
  }

  const dropSource = async (sourceId?: string) => {
    if (!id || !sourceId) return
    setSourceBusy(sourceId)
    setSourceError('')
    setSourceNotice('')
    try {
      const res = await writerAPI.removeSource(id, sourceId)
      setSources((res.data.data as any)?.sources || [])
    } catch (err: any) {
      setSourceError(err?.response?.data?.message || t('writer.sourceRemoveFailed'))
    } finally {
      setSourceBusy('')
    }
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <h1 className="mb-6 text-xl font-extrabold">{id ? t('writer.editArticle') : t('writer.newArticle')}</h1>
      {error && <div className="mb-4 p-3 rounded-lg bg-red-50 text-red-700 text-sm">{error}</div>}
      <form onSubmit={handleSubmit} className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={t('writer.title')} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" required />
        <textarea value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} placeholder={t('writer.summary')} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" rows={3} required />
        <div className="rounded-xl border border-blue-100 bg-blue-50/60 p-4">
          <div className="mb-2 flex items-center gap-2 text-sm font-bold text-blue-950"><Search className="h-4 w-4" /> Search engine preview</div>
          <label className="block text-xs font-semibold text-slate-700" htmlFor="article-meta-description">SEO meta description</label>
          <textarea id="article-meta-description" value={form.metaDescription} onChange={(event) => setForm((current: any) => ({ ...current, metaDescription: event.target.value }))} maxLength={200} rows={3} placeholder="Write a clear 140–160 character summary that explains this article to Google and readers." className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
          <div className="mt-1 flex justify-between gap-2 text-[11px] text-slate-500"><span>Use the main topic naturally; avoid keyword stuffing.</span><span>{form.metaDescription.length}/200</span></div>
          <p className="mt-2 text-xs font-semibold text-blue-900">{form.title || 'Your article title'}</p>
          <p className="text-xs text-slate-600">{form.metaDescription || form.summary || 'Your search result description will appear here.'}</p>
        </div>
        <section aria-label="Editorial and search quality checklist" className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900">Editorial quality checklist</h2>
            <span className="text-xs font-semibold text-slate-600">{completedQualityChecks}/{qualityChecks.length} checks complete</span>
          </div>
          <p className="mt-1 text-xs text-slate-500">Guidance to help readers and search engines understand the story. These checks never block a legitimate breaking-news update.</p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {qualityChecks.map((item) => (
              <li key={item.label} className="flex items-start gap-2 text-xs">
                <span aria-hidden="true" className={item.done ? 'font-bold text-emerald-700' : 'font-bold text-amber-700'}>{item.done ? '✓' : '○'}</span>
                <span className={item.done ? 'text-slate-700' : 'text-slate-600'}>{item.label}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11px] text-slate-500">Current article length: {contentWords.toLocaleString()} words. Short updates can be appropriate when the news itself is brief; never add filler just to reach a target.</p>
        </section>
        <textarea value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} placeholder={t('writer.content')} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" rows={12} required />
        <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" required>
          <option value="">{t('writer.category')}</option>
          {sections.map(({ category }) => <option key={category._id} value={category._id}>{categoryLabel(category, t)}</option>)}
        </select>
        <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder={t('writer.tags')} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
        <div>
          <label className="mb-2 block text-sm font-semibold">{t('writer.featuredImage')}</label>
          <div className="flex items-center gap-3">
            <label className="cursor-pointer rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white hover:bg-blue-800 transition-colors">
              {imageFileName ? imageFileName : t('writer.chooseImage')}
              <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={handleImageUpload} className="hidden" />
            </label>
            {imageFileName && (
              <button type="button" onClick={handleRemoveImage} className="text-xs text-red-600 hover:underline">
                Remove
              </button>
            )}
          </div>
          {uploading && <p className="mt-2 text-xs text-slate-500">{t('writer.uploading')}</p>}
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <label className="mb-2 block text-xs font-bold text-slate-700">Find an image on Wikimedia Commons</label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input value={commonsQuery} onChange={(event) => setCommonsQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void searchCommons() } }} placeholder="Search a person, place or news topic" className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
              <button type="button" onClick={() => void searchCommons()} disabled={commonsBusy} className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-800 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"><Search className="h-3.5 w-3.5" />{commonsBusy ? 'Searching…' : 'Search Commons'}</button>
            </div>
            <p className="mt-2 text-[11px] text-slate-500">Selecting an image fills its contributor credit and Commons file page. Check the licence before publication.</p>
            {commonsError && <p role="status" className="mt-2 text-xs text-amber-800">{commonsError}</p>}
            {commonsPhotos.length > 0 && <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">{commonsPhotos.map((photo) => <button type="button" key={photo.url} onClick={() => chooseCommonsPhoto(photo)} className={`overflow-hidden rounded-lg border bg-white text-left ${form.featuredImage === photo.url ? 'border-blue-600 ring-2 ring-blue-200' : 'border-slate-200'}`}><img src={photo.url} alt="" loading="lazy" className="aspect-video w-full object-cover" /><span className="block p-2 text-[10px]"><span className="block line-clamp-2 font-semibold text-slate-700">{photo.why || 'Wikimedia Commons image'}</span><span className="mt-1 block line-clamp-2 text-slate-500">{photo.credit}</span></span></button>)}</div>}
          </div>
          {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
          {form.featuredImage && (
            <div className="mt-3 relative">
              <MediaImage src={form.featuredImage} alt="" className="h-48 w-full rounded-lg object-cover border border-slate-200" />
              <span className="absolute top-2 right-2 rounded-full bg-emerald-500 text-white text-xs px-2 py-1">Image ready</span>
            </div>
          )}
          {/* Two honest lines about one photograph. What it shows, and whose it
              is - a picture the newsroom did not take has to say so. */}
          {form.featuredImage && (
            <div className="mt-3 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">{t('writer.imageCaption')}</label>
                <input
                  value={form.imageCaption}
                  onChange={(e) => setForm({ ...form, imageCaption: e.target.value })}
                  maxLength={240}
                  placeholder={t('writer.imageCaptionHint')}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">{t('writer.imageCredit')}</label>
                <input
                  value={form.imageCredit}
                  onChange={(e) => setForm({ ...form, imageCredit: e.target.value })}
                  maxLength={160}
                  placeholder={t('writer.imageCreditHint')}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
            </div>
          )}
        </div>
        <StoryVideoField value={form.videoUrl} onChange={(videoUrl) => setForm({ ...form, videoUrl })} />
        {/* One picture and one clip were never enough for a day's reporting.
            What comes after them is the author's list, in their order, each with
            its own caption and credit. */}
        <StoryMediaField value={media} onChange={setMedia} />
        {/* What the story is standing on. Filed per source rather than with the
            save, because a source is a fact about the reporting and not a line
            of the copy: it is on the record the moment it is named, and the desk
            - never the writer - is the one who says it was checked. */}
        {id && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-sm font-bold text-slate-800">{t('writer.sources')}</p>
            <p className="mt-1 text-xs text-slate-500">{t('writer.sourcesHint')}</p>

            {sources.length > 0 && (
              <ul className="mt-3 space-y-2">
                {sources.map((source, index) => (
                  <li key={source._id || `source-${index}`} className="flex items-start justify-between gap-3 rounded-lg bg-white p-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-800">{source.title || source.organization || source.url}</p>
                      <p className="text-xs text-slate-500">
                        {t(`articles.sourceType.${source.type || 'link'}`)}
                        {source.organization ? ` · ${source.organization}` : ''}
                        {' · '}
                        {source.verificationStatus === 'verified'
                          ? t('articles.sourceVerified')
                          : source.verificationStatus === 'rejected'
                            ? t('articles.sourceRejected')
                            : t('articles.sourcePending')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void dropSource(source._id)}
                      disabled={sourceBusy !== ''}
                      className="shrink-0 text-xs font-semibold text-red-600 hover:underline disabled:opacity-40"
                    >
                      {sourceBusy === source._id ? t('writer.removing') : t('writer.removeSource')}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <form onSubmit={addSource} className="mt-3 space-y-2">
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  value={sourceForm.title}
                  onChange={(e) => setSourceForm({ ...sourceForm, title: e.target.value })}
                  maxLength={200}
                  placeholder={t('writer.sourceTitle')}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                />
                <input
                  value={sourceForm.organization}
                  onChange={(e) => setSourceForm({ ...sourceForm, organization: e.target.value })}
                  maxLength={160}
                  placeholder={t('writer.sourceOrg')}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                />
                <input
                  value={sourceForm.url}
                  onChange={(e) => setSourceForm({ ...sourceForm, url: e.target.value })}
                  placeholder={t('writer.sourceUrl')}
                  inputMode="url"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm sm:col-span-2"
                />
                <select
                  value={sourceForm.type}
                  onChange={(e) => setSourceForm({ ...sourceForm, type: e.target.value })}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  {['link', 'document', 'interview', 'official-data', 'observation'].map((kind) => (
                    <option key={kind} value={kind}>{t(`articles.sourceType.${kind}`)}</option>
                  ))}
                </select>
                <input
                  type="date"
                  value={sourceForm.accessedAt}
                  onChange={(e) => setSourceForm({ ...sourceForm, accessedAt: e.target.value })}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                />
                <textarea
                  value={sourceForm.quote}
                  onChange={(e) => setSourceForm({ ...sourceForm, quote: e.target.value })}
                  rows={2}
                  maxLength={600}
                  placeholder={t('writer.sourceQuote')}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm sm:col-span-2"
                />
              </div>
              {sourceError && <p role="alert" className="text-xs font-semibold text-red-700">{sourceError}</p>}
              {sourceNotice && <p className="text-xs font-semibold text-emerald-700">{sourceNotice}</p>}
              <button
                type="submit"
                disabled={sourceBusy !== '' || (!sourceForm.title.trim() && !sourceForm.url.trim())}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                {sourceBusy === 'add' ? t('writer.addingSource') : t('writer.addSource')}
              </button>
            </form>
          </div>
        )}

        {/* A live story rewritten is a story somebody already shared. The note
            says what the new copy answers, and the desk reads it with the
            version it replaces. */}
        {id && status !== 'draft' && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">{t('writer.editNote')}</label>
            <input
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              maxLength={300}
              placeholder={t('writer.editNoteHint')}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
        )}

        <button disabled={loading} className="rounded-lg bg-blue-700 px-6 py-2 text-sm font-bold text-white disabled:opacity-50">{loading ? t('writer.saving') : t('writer.save')}</button>
      </form>
    </div>
  )
}
