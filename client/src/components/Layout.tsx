import { Outlet, Link, useLocation, useNavigate } from 'react-router-dom'
import { useState, useEffect, lazy, Suspense } from 'react'
import { Home, Layers, PieChart, Settings, BrainCircuit, Flame, Award, ShoppingBag } from 'lucide-react'
import { motion } from 'framer-motion'
import { useAppStore } from '@/store/useAppStore'
import { cn } from '@/lib/utils'
import { useQuery } from '@tanstack/react-query'
import axios from 'axios'
import { VocaburnLogo } from './VocaburnLogo'
const ShopModal = lazy(() => import('./ShopModal').then(m => ({ default: m.ShopModal })))

export default function Layout() {
  const { user, userSettings, gamify, setUser, setGamify, isLoggedIn, authConfig } = useAppStore()
  const location = useLocation()
  const navigate = useNavigate()
  const [isShopOpen, setIsShopOpen] = useState<boolean>(false)

  // Synchronize Dark Mode with user global settings
  useEffect(() => {
    if (userSettings?.theme === 'dark') {
      document.documentElement.classList.add('dark')
    } else {
      document.documentElement.classList.remove('dark')
    }
  }, [userSettings?.theme])

  // Ensure data is loaded even if we land on subpages (only if logged in)
  const { data, refetch } = useQuery({
    queryKey: ['dashboard'],
    queryFn: async () => {
      const res = await axios.get('/api/v1/dashboard/data')
      setUser(res.data.user)
      setGamify(res.data.gamify)
      return res.data
    },
    staleTime: 5 * 60 * 1000, // 5 mins
    enabled: isLoggedIn
  })
  
  const navItems = [
    { label: 'Home', path: '/', icon: Home },
    { label: 'Decks', path: '/decks', icon: Layers },
    { label: 'Stats', path: '/stats', icon: PieChart },
    { label: 'Settings', path: '/settings', icon: Settings },
  ]

  if (user?.role === 'admin') {
    navItems.push({ label: 'Admin', path: '/admin', icon: BrainCircuit })
  }

  const isLandingPage = location.pathname === '/' && !isLoggedIn
  const isDashboard = location.pathname === '/' || location.pathname === '/dashboard'
  const isFullscreenPlay = location.pathname.includes('/play') || 
                          location.pathname.includes('/practice/')
  const isDeckDetail = /^\/decks\/[^/]+$/.test(location.pathname)
  const isImmersiveView = isFullscreenPlay || isDeckDetail
  const showDesktopHeader = !isLandingPage && !isFullscreenPlay
  const showBottomNav = isLoggedIn && !isImmersiveView

  const renderMobileNavIcon = (label: string, isActive: boolean) => {
    if (label === 'Home') {
      return isActive ? (
        <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor">
          <path d="M12.97 2.59a1.5 1.5 0 0 0-1.94 0l-7.5 6.36A1.5 1.5 0 0 0 3 10.1V19.5A2.5 2.5 0 0 0 5.5 22h3.75a.75.75 0 0 0 .75-.75v-5.25a2 2 0 0 1 4 0v5.25c0 .41.34.75.75.75H18.5A2.5 2.5 0 0 0 21 19.5V10.1a1.5 1.5 0 0 0-.53-1.15l-7.5-6.36Z" />
        </svg>
      ) : (
        <Home className="w-6 h-6 stroke-[1.85]" />
      )
    }
    if (label === 'Decks') {
      return isActive ? (
        <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none">
          <path
            d="M12 2.5L2.5 7.2L12 11.9L21.5 7.2L12 2.5Z"
            fill="currentColor"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path
            d="M2.5 12.2L12 16.9L21.5 12.2"
            stroke="currentColor"
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M2.5 17.2L12 21.9L21.5 17.2"
            stroke="currentColor"
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        <Layers className="w-6 h-6 stroke-[1.85]" />
      )
    }
    if (label === 'Stats') {
      return isActive ? (
        <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor">
          <rect x="3" y="11.5" width="4.5" height="9" rx="1.5" />
          <rect x="9.75" y="4" width="4.5" height="16.5" rx="1.5" />
          <rect x="16.5" y="8" width="4.5" height="12.5" rx="1.5" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3.5" y="12" width="4" height="8" rx="1.2" />
          <rect x="10" y="4.5" width="4" height="15.5" rx="1.2" />
          <rect x="16.5" y="8.5" width="4" height="11.5" rx="1.2" />
        </svg>
      )
    }
    return (
      <Settings className={cn("w-6 h-6", isActive ? "stroke-[2.4]" : "stroke-[1.85]")} />
    )
  }

  return (
    <div className={cn(
      "min-h-screen flex flex-col",
      isLoggedIn 
        ? (isImmersiveView
            ? "pb-0 h-screen h-[100dvh] overflow-hidden" 
            : "pb-28 md:pb-0 md:h-screen md:w-screen md:overflow-hidden")
        : ""
    )}>

      {/* Desktop Header */}
      {showDesktopHeader && (
        <header className={cn(
          "fixed top-0 left-0 right-0 z-[110] border-b hidden md:flex items-center transition-all duration-300",
          isLoggedIn 
            ? "bg-white/95 backdrop-blur-xl border-slate-200/75 text-slate-900" 
            : "bg-slate-950/80 border-white/5 text-white"
        )}>
          <div className="w-full max-w-[1700px] 2xl:max-w-[1900px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 py-2 short:py-1.5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-5 lg:gap-7">
              <Link to="/" className="active:scale-95 transition-all flex items-center shrink-0">
                <VocaburnLogo height="md" />
              </Link>
              {isLoggedIn && (
                <nav className="flex items-center p-1 bg-slate-100/80 border border-slate-200/60 rounded-xl gap-0.5">
                  {navItems.map((item) => {
                    const Icon = item.icon
                    const isActive = item.path === '/' 
                      ? (location.pathname === '/' || location.pathname === '/dashboard')
                      : location.pathname.startsWith(item.path)
                    return (
                      <Link 
                        key={item.path}
                        to={item.path} 
                        className={cn(
                          "relative flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[13px] tracking-tight transition-all duration-200 select-none group cursor-pointer",
                          isActive 
                            ? "text-slate-900 font-bold" 
                            : "text-slate-500 hover:text-slate-900 hover:bg-white/50 font-semibold"
                        )}
                      >
                        {isActive && (
                          <motion.div 
                            layoutId="desktopNavActive"
                            className="absolute inset-0 bg-white rounded-lg shadow-2xs border border-slate-200/60"
                            transition={{ type: "spring", stiffness: 450, damping: 32 }}
                          />
                        )}
                        <span className="relative z-10 flex items-center gap-1.5">
                          <Icon className={cn(
                            "w-3.5 h-3.5 transition-all duration-200",
                            isActive 
                              ? "text-orange-500 stroke-[2.3]" 
                              : "text-slate-400 group-hover:text-slate-600 stroke-[1.9]"
                          )} />
                          <span>{item.label}</span>
                        </span>
                      </Link>
                    )
                  })}
                </nav>
              )}
            </div>
            
            {isLoggedIn ? (
              <div className="flex items-center gap-2">
                {/* Unified Streak & Level Pill */}
                <div className="flex items-center gap-2 px-2.5 py-1 bg-slate-50 border border-slate-200/80 rounded-xl">
                  <div className="flex items-center gap-1">
                    <Flame className="w-3.5 h-3.5 text-orange-500 fill-orange-500" />
                    <span className="text-xs font-bold text-slate-800 tabular-nums">{gamify.streak}d</span>
                  </div>
                  <span className="w-px h-3.5 bg-slate-200" />
                  <div className="flex items-center gap-1">
                    <Award className="w-3.5 h-3.5 text-indigo-500 stroke-[2.2]" />
                    <span className="text-xs font-bold text-slate-800 tabular-nums">Lv.{gamify.level}</span>
                  </div>
                </div>

                {/* Clean Shop Button */}
                <button
                  onClick={() => setIsShopOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1 bg-white hover:bg-orange-50/60 border border-slate-200/80 hover:border-orange-200 rounded-xl text-xs font-bold text-slate-700 hover:text-orange-600 shadow-2xs transition-all active:scale-95 cursor-pointer"
                  title="Shop & Inventory"
                >
                  <ShoppingBag className="w-3.5 h-3.5 text-orange-500 stroke-[2.2]" />
                  <span>Shop</span>
                </button>

                {/* User Info / Avatar */}
                <Link to="/profile" className="flex items-center gap-2 pl-2 ml-0.5 border-l border-slate-200/80 hover:opacity-85 transition-opacity">
                  <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-orange-500 to-amber-500 flex items-center justify-center text-white font-bold text-xs shadow-xs">
                    {user?.username?.charAt(0)?.toUpperCase() || 'U'}
                  </div>
                  <span className="text-xs font-bold text-slate-800 max-w-[120px] truncate hidden lg:inline">
                    {user?.username || 'User'}
                  </span>
                </Link>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <Link
                  to="/login"
                  className="px-4 py-2 text-xs font-bold text-slate-300 hover:text-white transition-colors"
                >
                  Sign In
                </Link>
                {authConfig?.sso_enabled ? (
                  <a
                    href={authConfig.jump_url ? authConfig.jump_url.replace('/api/auth/jump/', '/auth/register?client_id=') : 'http://localhost:5000/auth/register?client_id=vocaburn-v1'}
                    className="px-5 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest bg-gradient-to-r from-indigo-500 to-pink-500 hover:from-indigo-600 hover:to-pink-600 text-white shadow-lg shadow-indigo-500/20 active:scale-95 transition-all"
                  >
                    Sign Up
                  </a>
                ) : (
                  <Link
                    to="/login"
                    className="px-5 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest bg-gradient-to-r from-indigo-500 to-pink-500 hover:from-indigo-600 hover:to-pink-600 text-white shadow-lg shadow-indigo-500/20 active:scale-95 transition-all"
                  >
                    Sign Up
                  </Link>
                )}
              </div>
            )}
          </div>
        </header>
      )}

      <main className={cn(
        "flex-1 w-full min-h-0",
        isLoggedIn 
          ? (isFullscreenPlay 
              ? "pt-0 h-full overflow-hidden" 
              : "pt-0 md:pt-[60px] short:md:pt-[52px] md:h-full md:min-h-0 md:overflow-hidden")
          : ""
      )}>
        <Outlet />
      </main>

      {/* Modern Flat Mobile Bottom Bar */}
      {showBottomNav && (
        <div className="fixed bottom-0 left-0 right-0 z-[120] md:hidden bg-white dark:bg-slate-900 border-t border-slate-200/80 dark:border-slate-800 px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
          <nav className="grid grid-cols-4 items-center w-full max-w-md mx-auto h-[48px]">
            {navItems.filter(item => item.label !== 'Admin').map((item) => {
              const isActive = item.path === '/' 
                ? (location.pathname === '/' || location.pathname === '/dashboard')
                : location.pathname.startsWith(item.path)
              
              return (
                <Link 
                  key={item.path}
                  to={item.path} 
                  className={cn(
                    "flex flex-col items-center justify-center h-full select-none transition-colors duration-150 cursor-pointer active:opacity-70 outline-none focus:outline-none focus-visible:outline-none",
                    isActive ? "text-orange-500 dark:text-orange-400" : "text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300"
                  )}
                >
                  {renderMobileNavIcon(item.label, isActive)}
                  <span className={cn(
                    "text-[10.5px] tracking-tight mt-0.5 leading-none",
                    isActive 
                      ? "font-bold text-orange-500 dark:text-orange-400" 
                      : "font-medium text-slate-400 dark:text-slate-500"
                  )}>
                    {item.label}
                  </span>
                </Link>
              )
            })}
          </nav>
        </div>
      )}

      {/* Shop & Inventory Modal */}
      {isShopOpen && (
        <Suspense fallback={null}>
          <ShopModal
            isOpen={isShopOpen}
            onClose={() => setIsShopOpen(false)}
            onPurchaseSuccess={() => refetch()}
          />
        </Suspense>
      )}
    </div>
  )
}
