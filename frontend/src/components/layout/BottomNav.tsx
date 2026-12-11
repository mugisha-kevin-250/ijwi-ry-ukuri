import { Link, useLocation } from 'react-router-dom'
import { Home, LayoutGrid, User, List, Search } from 'lucide-react'
import { useI18n } from '../../context/I18nContext'
import { useAuth } from '../../context/AuthContext'

/**
 * Phone-first navigation. Five destinations cover the most common reader
 * journeys and remain reachable without scrolling back to the top of a page.
 */
export default function BottomNav() {
  const location = useLocation()
  const { user } = useAuth()
  const { t } = useI18n()
  const isActive = (path: string) => path === '/'
    ? location.pathname === '/'
    : location.pathname === path || location.pathname.startsWith(`${path}/`)
  const accountHref = user?._id ? `/user/${user._id}` : '/login'

  const itemClass = (active: boolean) =>
    `relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
      active ? 'text-blue-700 dark:text-blue-300' : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
    }`

  return (
    <nav
      translate="no"
      aria-label="Primary navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200/90 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_24px_rgba(15,23,42,0.07)] backdrop-blur-xl dark:border-slate-700 dark:bg-slate-950/95 md:hidden"
    >
      <div className="mx-auto flex min-h-[64px] max-w-xl items-stretch justify-around gap-1 px-2 pt-1.5">
        <Link to="/" aria-label={t('nav.home')} aria-current={isActive('/') ? 'page' : undefined} className={itemClass(isActive('/'))}>
          {isActive('/') && <span className="absolute -top-1 h-0.5 w-8 rounded-full bg-blue-600" />}
          <Home className="h-5 w-5" strokeWidth={isActive('/') ? 2.6 : 2} />
          <span className="truncate">{t('nav.home')}</span>
        </Link>
        <Link to="/articles" aria-label={t('nav.articles')} aria-current={isActive('/articles') ? 'page' : undefined} className={itemClass(isActive('/articles'))}>
          {isActive('/articles') && <span className="absolute -top-1 h-0.5 w-8 rounded-full bg-blue-600" />}
          <List className="h-5 w-5" strokeWidth={isActive('/articles') ? 2.6 : 2} />
          <span className="truncate">{t('nav.articles')}</span>
        </Link>
        <Link to="/search" aria-label={t('nav.search')} aria-current={isActive('/search') ? 'page' : undefined} className={itemClass(isActive('/search'))}>
          {isActive('/search') && <span className="absolute -top-1 h-0.5 w-8 rounded-full bg-blue-600" />}
          <Search className="h-5 w-5" strokeWidth={isActive('/search') ? 2.6 : 2} />
          <span className="truncate">{t('nav.search')}</span>
        </Link>
        <Link to="/categories" aria-label={t('nav.categories')} aria-current={isActive('/categories') ? 'page' : undefined} className={itemClass(isActive('/categories'))}>
          {isActive('/categories') && <span className="absolute -top-1 h-0.5 w-8 rounded-full bg-blue-600" />}
          <LayoutGrid className="h-5 w-5" strokeWidth={isActive('/categories') ? 2.6 : 2} />
          <span className="truncate">{t('nav.categories')}</span>
        </Link>
        <Link
          to={accountHref}
          aria-label={user ? t('nav.profile') : t('nav.login')}
          aria-current={isActive('/login') || (user?._id ? isActive(`/user/${user._id}`) : false) ? 'page' : undefined}
          className={itemClass(isActive('/login') || (user?._id ? isActive(`/user/${user._id}`) : false))}
        >
          {(isActive('/login') || (user?._id ? isActive(`/user/${user._id}`) : false)) && <span className="absolute -top-1 h-0.5 w-8 rounded-full bg-blue-600" />}
          <User className="h-5 w-5" />
          <span className="truncate">{user ? t('nav.profile') : t('nav.login')}</span>
        </Link>
      </div>
    </nav>
  )
}
