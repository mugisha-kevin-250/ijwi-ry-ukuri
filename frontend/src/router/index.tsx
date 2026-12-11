import { createBrowserRouter, Navigate, Outlet, ScrollRestoration, useLocation, useParams } from 'react-router-dom'
import { type ReactNode, Suspense, lazy, useEffect, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { can, canAny, deskHomeFor, isStaff, permissionsKnown } from '../utils/deskAccess'
import type { PermissionName } from '../types'
import { sectionHrefFor } from '../data/sections'
import { trackPageView } from '../utils/analytics'
import RouteProgressBar from '../components/common/RouteProgressBar'
import RouteFallback from '../components/common/RouteFallback'
import ErrorBoundary from '../components/common/ErrorBoundary'
import OfflineNotice from '../components/common/OfflineNotice'
import RouteErrorScreen from '../components/common/RouteErrorScreen'
import WriterAccessGate from '../components/auth/WriterAccessGate'
import { holdNavigation } from '../utils/apiActivity'
import { SkeletonBlock } from '../components/common/Skeleton'
import AdminLayout from '../layouts/AdminLayout'
import PublicLayout from '../layouts/PublicLayout'
import WriterLayout from '../layouts/WriterLayout'
import HomePage from '../pages/public/HomePage'
//
// Everything below this line is downloaded only when a reader asks for it.
//
// The rule for what stays above is: a page a cold visitor can arrive at directly
// from a search result, a shared link or the home screen is compiled into the
// first piece of JavaScript, and everything else waits. A reader who lands on a
// story has that story's code already; a reader who never opens the newsroom's
// own screens never downloads the charts, the article form or the live-video
// socket client that those screens are built from.
//
const ArticleDetailPage = lazy(() => import('../pages/public/ArticleDetailPage'))
const AboutPage = lazy(() => import('../pages/public/AboutPage'))
const AdvertisingPage = lazy(() => import('../pages/public/AdvertisingPage'))
const ArticleListPage = lazy(() => import('../pages/public/ArticleListPage'))
const GlobalNewsPage = lazy(() => import('../pages/public/GlobalNewsPage'))
const AuthPage = lazy(() => import('../pages/public/AuthPage'))
const AuthorsPage = lazy(() => import('../pages/public/AuthorsPage'))
const CategoriesPage = lazy(() => import('../pages/public/CategoriesPage'))
const CategoryPage = lazy(() => import('../pages/public/CategoryPage'))
const ContactPage = lazy(() => import('../pages/public/ContactPage'))
const CookiePolicyPage = lazy(() => import('../pages/public/CookiePolicyPage'))
const CorrectionsPage = lazy(() => import('../pages/public/CorrectionsPage'))
const DisclaimerPage = lazy(() => import('../pages/public/DisclaimerPage'))
const EditorialPolicyPage = lazy(() => import('../pages/public/EditorialPolicyPage'))
const LivePage = lazy(() => import('../pages/public/LivePage'))
const LiveSportsPage = lazy(() => import('../pages/public/LiveSportsPage'))
const MyLibraryPage = lazy(() => import('../pages/public/MyLibraryPage'))
const PasswordRecoveryPage = lazy(() => import('../pages/public/PasswordRecoveryPage'))
const PrivacyPage = lazy(() => import('../pages/public/PrivacyPage'))
const RadarAiPage = lazy(() => import('../pages/public/RadarAiPage'))
const RadioPage = lazy(() => import('../pages/public/RadioPage'))
const MusicShowbizPage = lazy(() => import('../pages/public/MusicShowbizPage'))
const SearchPage = lazy(() => import('../pages/public/SearchPage'))
const SectionPage = lazy(() => import('../pages/public/SectionPage'))
const TermsPage = lazy(() => import('../pages/public/TermsPage'))
const UserProfilePage = lazy(() => import('../pages/public/UserProfilePage'))
const WeatherPage = lazy(() => import('../pages/public/WeatherPage'))

const DashboardPage = lazy(() => import('../pages/dashboard/DashboardPage'))

const EditorCommentsPage = lazy(() => import('../pages/editor/EditorCommentsPage'))
const AssignmentsPage = lazy(() => import('../pages/shared/AssignmentsPage'))
const EditorDashboardPage = lazy(() => import('../pages/editor/EditorDashboardPage'))
const EditorQueuePage = lazy(() => import('../pages/editor/EditorQueuePage'))
const EditorReviewPage = lazy(() => import('../pages/editor/EditorReviewPage'))

const AdminAiWriterPage = lazy(() => import('../pages/admin/AdminAiWriterPage'))
const AdminAiActivityPage = lazy(() => import('../pages/admin/AdminAiActivityPage'))
const AdminArticlesPage = lazy(() => import('../pages/admin/AdminArticlesPage'))
const AdminGlobalNewsPage = lazy(() => import('../pages/admin/AdminGlobalNewsPage'))
const AdminAdsPage = lazy(() => import('../pages/admin/AdminAdsPage'))
const AdminCategoriesPage = lazy(() => import('../pages/admin/AdminCategoriesPage'))
const AdminLoginPage = lazy(() => import('../pages/admin/AdminLoginPage'))
const AdminMailPage = lazy(() => import('../pages/admin/AdminMailPage'))
const AdminSchedulerPage = lazy(() => import('../pages/admin/AdminSchedulerPage'))
const AdminSystemHealthPage = lazy(() => import('../pages/admin/AdminSystemHealthPage'))
const AdminMessagesPage = lazy(() => import('../pages/admin/AdminMessagesPage'))
const AdminAuditLogPage = lazy(() => import('../pages/admin/AdminAuditLogPage'))
const AdminPayoutsPage = lazy(() => import('../pages/admin/AdminPayoutsPage'))
const AdminSettingsPage = lazy(() => import('../pages/admin/AdminSettingsPage'))
const AdminMusicPage = lazy(() => import('../pages/admin/AdminMusicPage'))
const AdminNewsroomWorkspacePage = lazy(() => import('../pages/admin/AdminNewsroomWorkspacePage'))
const AdminUserDetailPage = lazy(() => import('../pages/admin/AdminUserDetailPage'))
const AdminUsersPage = lazy(() => import('../pages/admin/AdminUsersPage'))
const AdminWritersPage = lazy(() => import('../pages/admin/AdminWritersPage'))

const WriterArticleEditorPage = lazy(() => import('../pages/writer/WriterArticleEditorPage'))
const WriterArticlesPage = lazy(() => import('../pages/writer/WriterArticlesPage'))
const WriterDashboardPage = lazy(() => import('../pages/writer/WriterDashboardPage'))
const WriterEarningsPage = lazy(() => import('../pages/writer/WriterEarningsPage'))

// A page behind a role check can now be a chunk that has to be fetched, and the
// gate that decides whether to render it is not that fetch. So the boundary sits
// outside the gate, at the route, and the fallback is the same quiet placeholder
// the public pages use.
function DelayedPage({ children }: { children: ReactNode }) {
  return <Suspense fallback={<RouteFallback />}>{children}</Suspense>
}

/**
 * Which piece of JavaScript answers which address.
 *
 * The pages above are downloaded only when they are asked for, and a click used
 * to be the first moment anyone requested the file - so the reader watched a
 * placeholder while the phone fetched the page it had already decided to open.
 * A hovered, touched or keyboard-focused link asks for the same file a moment
 * earlier, and the answer is already in the browser when the tap lands: the
 * reader stays on the page they were on, and the next one replaces it whole.
 *
 * The addresses are matched static-first, then in the order they are written, so
 *"/articles" is never answered by the catch-all"/:section" page.
 */
const PAGE_LOADERS: { path: string; load: () => Promise<unknown> }[] = [
  { path: '/login', load: () => import('../pages/public/AuthPage') },
  { path: '/register', load: () => import('../pages/public/AuthPage') },
  { path: '/forgot-password', load: () => import('../pages/public/PasswordRecoveryPage') },
  { path: '/articles', load: () => import('../pages/public/ArticleListPage') },
  { path: '/global-news', load: () => import('../pages/public/GlobalNewsPage') },
  { path: '/article/:slug', load: () => import('../pages/public/ArticleDetailPage') },
  { path: '/categories', load: () => import('../pages/public/CategoriesPage') },
  { path: '/category/:slug', load: () => import('../pages/public/CategoryPage') },
  { path: '/authors', load: () => import('../pages/public/AuthorsPage') },
  { path: '/live', load: () => import('../pages/public/LivePage') },
  { path: '/live/:id', load: () => import('../pages/public/LivePage') },
  { path: '/live-sports', load: () => import('../pages/public/LiveSportsPage') },
  { path: '/weather', load: () => import('../pages/public/WeatherPage') },
  { path: '/radar-ai', load: () => import('../pages/public/RadarAiPage') },
  { path: '/radio', load: () => import('../pages/public/RadioPage') },
  { path: '/music', load: () => import('../pages/public/MusicShowbizPage') },
  { path: '/mugishaimekevin/music', load: () => import('../pages/admin/AdminMusicPage') },
  { path: '/mugishaimekevin/newsroom', load: () => import('../pages/admin/AdminNewsroomWorkspacePage') },
  { path: '/search', load: () => import('../pages/public/SearchPage') },
  { path: '/library', load: () => import('../pages/public/MyLibraryPage') },
  { path: '/about', load: () => import('../pages/public/AboutPage') },
  { path: '/contact', load: () => import('../pages/public/ContactPage') },
  { path: '/editorial-policy', load: () => import('../pages/public/EditorialPolicyPage') },
  { path: '/corrections', load: () => import('../pages/public/CorrectionsPage') },
  { path: '/advertising', load: () => import('../pages/public/AdvertisingPage') },
  { path: '/privacy', load: () => import('../pages/public/PrivacyPage') },
  { path: '/cookies', load: () => import('../pages/public/CookiePolicyPage') },
  { path: '/disclaimer', load: () => import('../pages/public/DisclaimerPage') },
  { path: '/terms', load: () => import('../pages/public/TermsPage') },
  { path: '/user/:id', load: () => import('../pages/public/UserProfilePage') },
  { path: '/:section', load: () => import('../pages/public/SectionPage') },
  { path: '/:section/:sub', load: () => import('../pages/public/SectionPage') },
  { path: '/writer/dashboard', load: () => import('../pages/writer/WriterDashboardPage') },
  { path: '/writer/assignments', load: () => import('../pages/shared/AssignmentsPage') },
  { path: '/writer/articles', load: () => import('../pages/writer/WriterArticlesPage') },
  { path: '/writer/articles/new', load: () => import('../pages/writer/WriterArticleEditorPage') },
  { path: '/writer/articles/:id/edit', load: () => import('../pages/writer/WriterArticleEditorPage') },
  { path: '/writer/earnings', load: () => import('../pages/writer/WriterEarningsPage') },
  { path: '/writer/profile', load: () => import('../pages/public/UserProfilePage') },
  { path: '/editor/dashboard', load: () => import('../pages/editor/EditorDashboardPage') },
  { path: '/editor/assignments', load: () => import('../pages/shared/AssignmentsPage') },
  { path: '/editor/pending', load: () => import('../pages/editor/EditorQueuePage') },
  { path: '/editor/comments', load: () => import('../pages/editor/EditorCommentsPage') },
  { path: '/editor/articles/:id', load: () => import('../pages/editor/EditorReviewPage') },
  { path: '/editor/articles', load: () => import('../pages/writer/WriterArticlesPage') },
  { path: '/editor/articles/new', load: () => import('../pages/writer/WriterArticleEditorPage') },
  { path: '/editor/articles/:id/edit', load: () => import('../pages/writer/WriterArticleEditorPage') },
  { path: '/editor/earnings', load: () => import('../pages/writer/WriterEarningsPage') },
  { path: '/editor/profile', load: () => import('../pages/public/UserProfilePage') },
  { path: '/mugishaimekevin', load: () => import('../pages/dashboard/DashboardPage') },
  { path: '/mugishaimekevin/login', load: () => import('../pages/admin/AdminLoginPage') },
  { path: '/mugishaimekevin/dashboard', load: () => import('../pages/dashboard/DashboardPage') },
  { path: '/mugishaimekevin/users', load: () => import('../pages/admin/AdminUsersPage') },
  { path: '/mugishaimekevin/writers', load: () => import('../pages/admin/AdminWritersPage') },
  { path: '/mugishaimekevin/users/:id', load: () => import('../pages/admin/AdminUserDetailPage') },
  { path: '/mugishaimekevin/articles', load: () => import('../pages/admin/AdminArticlesPage') },
  { path: '/mugishaimekevin/ai-writer', load: () => import('../pages/admin/AdminAiWriterPage') },
  { path: '/mugishaimekevin/payouts', load: () => import('../pages/admin/AdminPayoutsPage') },
  { path: '/mugishaimekevin/messages', load: () => import('../pages/admin/AdminMessagesPage') },
  { path: '/mugishaimekevin/mail', load: () => import('../pages/admin/AdminMailPage') },
  { path: '/mugishaimekevin/scheduler', load: () => import('../pages/admin/AdminSchedulerPage') },
  { path: '/mugishaimekevin/ai-activities', load: () => import('../pages/admin/AdminAiActivityPage') },
  { path: '/mugishaimekevin/system-health', load: () => import('../pages/admin/AdminSystemHealthPage') },
  { path: '/mugishaimekevin/global-news', load: () => import('../pages/admin/AdminGlobalNewsPage') },
  { path: '/mugishaimekevin/categories', load: () => import('../pages/admin/AdminCategoriesPage') },
  { path: '/mugishaimekevin/advertising', load: () => import('../pages/admin/AdminAdsPage') },
  { path: '/mugishaimekevin/settings', load: () => import('../pages/admin/AdminSettingsPage') },
]

function pathIsFor(pattern: string, pathname: string): boolean {
  if (!pattern.includes(':')) return pattern === pathname
  const wanted = pattern.split('/').filter(Boolean)
  const asked = pathname.split('/').filter(Boolean)
  if (wanted.length !== asked.length) return false
  return wanted.every((part, index) => part.startsWith(':') || part === asked[index])
}

/** Ask for the page behind an address, if it is one that arrives in its own piece. */
function preloadPage(pathname: string): void {
  const entry =
    PAGE_LOADERS.find((page) => !page.path.includes(':') && page.path === pathname) ||
    PAGE_LOADERS.find((page) => page.path.includes(':') && pathIsFor(page.path, pathname))
  // A page that is already loaded settles at once, and a file that will not
  // arrive - an address that is not here, a dead network - is not worth telling
  // the reader about. Either way the navigation itself is untouched.
  if (entry) void entry.load().catch(() => {})
}

/**
 * Hovers, touches and keyboard focus all start the same fetch: the point is to
 * ask a moment before the reader commits, not to guess which of the three they
 * will use. Nothing here decides where the reader goes; a link they never tap
 * costs one file that sits unused in the cache.
 */
function RoutePrefetcher() {
  const location = useLocation()
  const here = `${location.pathname}${location.search}`
  useEffect(() => {
    const pathnameFor = (event: Event): string => {
      const anchor = (event.target as Element | null)?.closest?.('a')
      if (!anchor) return ''
      if (anchor.target && anchor.target !== '_self') return ''
      const href = anchor.getAttribute('href') || ''
      // Only this site's own pages, and only the address: a query string is the
      // same page with different words in the box.
      if (!href.startsWith('/') || href.startsWith('//')) return ''
      return href.split('?')[0].split('#')[0]
    }
    const onPointer = (event: Event) => {
      const anchor = (event.target as Element | null)?.closest?.('a')
      const pathname = pathnameFor(event)
      if (pathname) preloadPage(pathname)
      // The press, not the arrival, is when the reader starts waiting. A phone
      // has no hover to fetch the page with, so this is the first moment the
      // next screen's JavaScript is asked for - and the bar opens with it,
      // climbing over the page they are still looking at until the new one is
      // ready underneath it.
      const full = anchor?.getAttribute('href') || ''
      if (event.type === 'pointerdown' && pathname && full !== here) holdNavigation()
    }
    document.addEventListener('pointerover', onPointer, { passive: true })
    document.addEventListener('pointerdown', onPointer, { passive: true })
    document.addEventListener('focusin', onPointer, { passive: true })
    return () => {
      document.removeEventListener('pointerover', onPointer)
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('focusin', onPointer)
    }
  }, [here])

  return null
}

// A staff page asked for before the site knows who is reading it has to wait one
// request to find out. It waits quietly: the shapes below are where the desk
// appears, and the bar across the top is already answering the click that got
// the reader here. A page that said"Restoring your session…" in the middle of
// the screen was a second loader telling the reader nothing they could act on.
function SessionRestoring() {
  return (
    <div className="min-h-64 space-y-4 py-10" aria-hidden="true">
      <SkeletonBlock lines={2} className="max-w-md" />
      <SkeletonBlock lines={3} className="max-w-2xl" />
      <SkeletonBlock lines={3} className="max-w-2xl" />
    </div>
  )
}

/**
 * The desk gates.
 *
 * Each one asks the question the API asks - does this account hold this job -
 * and never a role name. The list it reads came from the server on sign-in, so
 * the gate and the route agree by construction: the day a job moves between
 * roles, this file does not have to know about it, and the screen a person is
 * refused is refused for the same reason by both doors.
 *
 * Three answers, not one:
 *   - nobody is signed in at all, so the door is the sign-in page - the admin
 *     desks go to the staff sign-in, everything else to the reader's;
 *   - the account is known not to hold the job, so it goes to the desk it does
 *     hold (`deskHomeFor`), which is where a WRITER bounced from the admin
 *     portal lands today: on their own shelf, not on a blank page;
 *   - the account's jobs are not in this browser yet - a session stored before
 *     the server began sending them. `AuthContext` asks the server once; the
 *     gate waits for the answer rather than hiding work somebody is in the
 *     middle of, but not forever: after a few seconds it lets the page through,
 *     because the API still decides for itself and its own refusal is worth more
 *     to a reader than a loader that never ends.
 */
const PERMISSION_WAIT_MS = 6000

function useDeskPermissions(user: ReturnType<typeof useAuth>['user']) {
  const known = permissionsKnown(user)
  const [ranOutOfPatience, setRanOutOfPatience] = useState(false)

  useEffect(() => {
    if (known) return
    const timer = window.setTimeout(() => setRanOutOfPatience(true), PERMISSION_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [known])

  if (known) return 'known' as const
  return ranOutOfPatience ? ('stale' as const) : ('asking' as const)
}

function RequireDesk({
  permissions,
  staffDoor = false,
  children,
}: {
  permissions: PermissionName[]
  // Which sign-in page an anonymous visitor is sent to. The admin portal has
  // its own door so that a reader stumbling onto the address is not invited to
  // guess staff credentials on the public form.
  staffDoor?: boolean
  children: ReactNode
}) {
  const { user, loading } = useAuth()
  const location = useLocation()
  const state = useDeskPermissions(user)

  if (loading) return <SessionRestoring />
  if (!user) {
    return <Navigate to={staffDoor ? '/mugishaimekevin/login' : '/login'} replace state={{ from: location.pathname }} />
  }
  if (state === 'asking') return <SessionRestoring />
  if (canAny(user, ...permissions)) return children
  return <Navigate to={deskHomeFor(user)} replace />
}

// The writing desk: filing a story. A READER is not turned away here, because
// the site has always answered "I would like to write" with the application
// form, and an admin approves it. Only a member of staff whose own job does not
// include writing is sent to the desk that is theirs, instead of being invited
// to apply for a job they were already given.
function RequireWrite({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  const state = useDeskPermissions(user)

  if (loading) return <SessionRestoring />
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (state === 'asking') return <SessionRestoring />
  if (can(user, 'writeStories')) return children
  if (isStaff(user)) return <Navigate to={deskHomeFor(user)} replace />
  return <WriterAccessGate />
}

// Readers who click a story from the footer were left wherever they had scrolled
// on the previous page, so each new page opens at the top and back/forward still
// returns them to the spot they left.
// Readers never reload a page here, so Google Analytics has to hear about every
// route change itself.
function usePageViews() {
  const { pathname, search } = useLocation()
  useEffect(() => {
    trackPageView(`${pathname}${search}`)
  }, [pathname, search])
}

// A topic link published before the section tree existed still works. The old
// /category/<slug> address forwards to the section page when the spelling belongs
// to the tree, and stays on the topic page when the admin made it themselves.
function CategorySectionRoute() {
  const { slug = '' } = useParams<{ slug: string }>()
  const href = sectionHrefFor({ slug })
  if (href) return <Navigate to={href} replace />
  return <CategoryPage />
}

function RootLayout() {
  usePageViews()
  return (
    <>
      <RouteProgressBar />
      <RoutePrefetcher />
      <OfflineNotice />
      {/* A page that falls over must not take the rest of the site with it:
          the boundary below turns the crash into a readable card, and the
          reader keeps the bar they came in on. */}
      <ErrorBoundary>
        <Outlet />
      </ErrorBoundary>
      <ScrollRestoration />
    </>
  )
}

export const router = createBrowserRouter([
  {
    element: <RootLayout />,
    // Every page here is downloaded when it is asked for, so the router is the
    // first place a dead network shows up. Its built-in screen is the wall of
    // red text readers reported as"the react error"; this replaces it.
    errorElement: <RouteErrorScreen />,
    children: [
      {
        path: '/',
        element: <PublicLayout />,
        children: [
          { index: true, element: <HomePage /> },
          { path: 'login', element: <AuthPage mode="login" /> },
          { path: 'register', element: <AuthPage mode="register" /> },
          // Password recovery lives beside the sign-in form rather than inside
          // it, because the reader arrives here already locked out and the page
          // has to stay standing on its own in a bookmark or a mail.
          { path: 'forgot-password', element: <PasswordRecoveryPage /> },
          { path: 'articles', element: <ArticleListPage /> },
          { path: 'global-news', element: <GlobalNewsPage /> },
          { path: 'article/:slug', element: <ArticleDetailPage /> },
          { path: 'categories', element: <CategoriesPage /> },
          // The authors directory. A static name, so it is matched before the
          // section routes below and cannot be mistaken for a beat slug.
          { path: 'authors', element: <AuthorsPage /> },
          { path: 'live', element: <LivePage /> },
          { path: 'live/:id', element: <LivePage /> },
          // The scores desk. Its own address rather than /sports/... because a
          // reader looking for a score is looking for the score, not for a
          // section of the archive, and because the name a search engine indexes
          // has to be the one on the tin.
          { path: 'live-sports', element: <LiveSportsPage /> },
          // RADAR Weather. Its own address because the owner indexes it himself,
          // and because a reader who wants the rain is not looking for a section
          // of the archive.
          { path: 'weather', element: <WeatherPage /> },
          // RADAR AI: the whole conversation, on its own address. The panel
          // under a story is one box for one question; this is the desk open for
          // as long as a reader wants to keep asking. A static name, so it is
          // matched before the section routes below.
          { path: 'radar-ai', element: <RadarAiPage /> },
          // RADAR Audio: the stories read aloud. A page, not a fake station.
          { path: 'radio', element: <RadioPage /> },
          { path: 'music', element: <DelayedPage><MusicShowbizPage /></DelayedPage> },
          { path: 'category/:slug', element: <CategorySectionRoute /> },
          { path: 'search', element: <SearchPage /> },
          { path: 'library', element: <MyLibraryPage /> },
          { path: 'about', element: <AboutPage /> },
          { path: 'contact', element: <ContactPage /> },
          { path: 'editorial-policy', element: <EditorialPolicyPage /> },
          { path: 'corrections', element: <CorrectionsPage /> },
          { path: 'advertising', element: <AdvertisingPage /> },
          { path: 'privacy', element: <PrivacyPage /> },
          { path: 'cookies', element: <CookiePolicyPage /> },
          { path: 'disclaimer', element: <DisclaimerPage /> },
          { path: 'terms', element: <TermsPage /> },
          { path: 'user/:id', element: <UserProfilePage /> },
          { path: ':section', element: <SectionPage /> },
          { path: ':section/:sub', element: <SectionPage /> },
        ],
      },
      {
        path: '/writer',
        element: <WriterLayout variant="writer" />,
        children: [
          { index: true, element: <Navigate to="dashboard" replace /> },
          { path: 'assignments', element: <RequireDesk permissions={['writeStories']}><AssignmentsPage /></RequireDesk> },
          { path: 'dashboard', element: <RequireWrite><WriterDashboardPage /></RequireWrite> },
          { path: 'articles', element: <RequireWrite><WriterArticlesPage /></RequireWrite> },
          { path: 'articles/new', element: <RequireWrite><WriterArticleEditorPage /></RequireWrite> },
          { path: 'articles/:id/edit', element: <RequireWrite><WriterArticleEditorPage /></RequireWrite> },
          { path: 'earnings', element: <RequireWrite><WriterEarningsPage /></RequireWrite> },
          { path: 'profile', element: <RequireWrite><UserProfilePage /></RequireWrite> },
        ],
      },
      {
        path: '/editor',
        element: <WriterLayout variant="editor" />,
        children: [
          { index: true, element: <Navigate to="dashboard" replace /> },
          // The review desk: deciding what readers see. `review` is the job the
          // API asks for on /api/editor/*, so the queue opens for a news editor
          // and an ad manager is sent to the desk that is theirs.
          { path: 'dashboard', element: <RequireDesk permissions={['review']}><EditorDashboardPage /></RequireDesk> },
          { path: 'assignments', element: <RequireDesk permissions={['review', 'writeStories']}><AssignmentsPage /></RequireDesk> },
          { path: 'pending', element: <RequireDesk permissions={['review']}><EditorQueuePage /></RequireDesk> },
          // Comments are their own door: the person who answers readers is not
          // always the person who approves stories, and the social desk holds
          // only this one.
          { path: 'comments', element: <RequireDesk permissions={['moderateComments']}><EditorCommentsPage /></RequireDesk> },
          { path: 'articles/:id', element: <RequireDesk permissions={['review']}><EditorReviewPage /></RequireDesk> },
          // An editor writes too, and their own shelf is the same screen a
          // writer uses; only the review desk above is a separate address.
          { path: 'articles', element: <RequireDesk permissions={['writeStories']}><WriterArticlesPage /></RequireDesk> },
          { path: 'articles/new', element: <RequireDesk permissions={['writeStories']}><WriterArticleEditorPage /></RequireDesk> },
          { path: 'articles/:id/edit', element: <RequireDesk permissions={['writeStories']}><WriterArticleEditorPage /></RequireDesk> },
          { path: 'earnings', element: <RequireDesk permissions={['writeStories']}><WriterEarningsPage /></RequireDesk> },
          { path: 'profile', element: <RequireDesk permissions={['writeStories']}><UserProfilePage /></RequireDesk> },
        ],
      },
      {
        path: '/mugishaimekevin',
        element: <AdminLayout />,
        children: [
          { index: true, element: <Navigate to="dashboard" replace /> },
          // One gate per desk, named for the job it does. The admin portal used
          // to be a single door that only the ADMIN role could open; each screen
          // now asks for the permission the API asks for on the same request,
          // which is how a desk can be handed to one person without handing
          // them the whole building. `staffDoor` keeps the anonymous visitor on
          // the staff sign-in instead of the reader's form.
          { path: 'dashboard', element: <RequireDesk staffDoor permissions={['viewNewsroomDesk']}><DashboardPage kind="admin" /></RequireDesk> },
          // The people list is read with the newsroom's permission and changed
          // only with the scarcest one on the matrix: reading who works here is
          // not the same job as deciding what they may do.
          { path: 'users', element: <RequireDesk staffDoor permissions={['viewNewsroomDesk']}><AdminUsersPage /></RequireDesk> },
          { path: 'writers', element: <RequireDesk staffDoor permissions={['manageUsers']}><AdminWritersPage /></RequireDesk> },
          { path: 'users/:id', element: <RequireDesk staffDoor permissions={['manageUsers']}><AdminUserDetailPage /></RequireDesk> },
          { path: 'articles', element: <RequireDesk staffDoor permissions={['viewNewsroomDesk']}><AdminArticlesPage /></RequireDesk> },
          { path: 'ai-writer', element: <RequireDesk staffDoor permissions={['runAiWriter']}><AdminAiWriterPage /></RequireDesk> },
          { path: 'ai-activities', element: <RequireDesk staffDoor permissions={['runAiWriter']}><AdminAiActivityPage /></RequireDesk> },
          { path: 'payouts', element: <RequireDesk staffDoor permissions={['managePayouts']}><AdminPayoutsPage /></RequireDesk> },
          { path: 'messages', element: <RequireDesk staffDoor permissions={['moderateMessages']}><AdminMessagesPage /></RequireDesk> },
          { path: 'audit-log', element: <RequireDesk staffDoor permissions={['viewNewsroomDesk']}><AdminAuditLogPage /></RequireDesk> },
          // The relay that mails codes, confirmations and alerts is a separate
          // question from the messages readers send us, so it has its own desk.
          { path: 'mail', element: <RequireDesk staffDoor permissions={['managePlatform']}><AdminMailPage /></RequireDesk> },
          // What the clock did on its own, and the way to finish a job a failed
          // minute left half-done. Owner-only, like the mail desk it sits beside.
          { path: 'scheduler', element: <RequireDesk staffDoor permissions={['managePlatform']}><AdminSchedulerPage /></RequireDesk> },
          { path: 'system-health', element: <RequireDesk staffDoor permissions={['managePlatform']}><AdminSystemHealthPage /></RequireDesk> },
          { path: 'global-news', element: <RequireDesk staffDoor permissions={['managePlatform']}><AdminGlobalNewsPage /></RequireDesk> },
          // The desk that owns the sections. It used to point at the reader's
          // /categories page, which shows what exists but lets nobody change it.
          { path: 'categories', element: <RequireDesk staffDoor permissions={['manageCategories']}><AdminCategoriesPage /></RequireDesk> },
          // The desk that sells the advertising spaces. Separate from the reader's
          // /advertising page, which only explains what is for sale.
          { path: 'advertising', element: <RequireDesk staffDoor permissions={['manageAds']}><AdminAdsPage /></RequireDesk> },
          { path: 'settings', element: <RequireDesk staffDoor permissions={['manageSettings']}><AdminSettingsPage /></RequireDesk> },
          { path: 'music', element: <RequireDesk staffDoor permissions={['manageMusic']}><AdminMusicPage /></RequireDesk> },
          { path: 'newsroom', element: <RequireDesk staffDoor permissions={['manageNewsroomOperations']}><AdminNewsroomWorkspacePage /></RequireDesk> },
        ],
      },
      // The admin sign-in sits outside every layout, so it is the one route that
      // carries its own boundary instead of borrowing the layout's.
      { path: '/mugishaimekevin/login', element: <DelayedPage><AdminLoginPage /></DelayedPage> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
])
