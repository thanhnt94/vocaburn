import { useEffect, lazy, Suspense } from 'react'
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import axios from 'axios'
import { useAppStore } from './store/useAppStore'
import Layout from './components/Layout'
import Dashboard from './pages/Dashboard'
import { ErrorBoundary } from './components/common/ErrorBoundary'
import { ToastContainer } from './components/common/ToastContainer'
import { PageLoadingScreen } from './components/common/PageLoadingScreen'
import { loadHomeCache, saveHomeCache, clearHomeCache } from './lib/homeCache'

// Lazy loaded secondary page components
const Landing = lazy(() => import('./pages/Landing'))
const Login = lazy(() => import('./pages/Login'))
const DecksPage = lazy(() => import('./pages/DecksPage'))
const DeckDetailPage = lazy(() => import('./pages/DeckDetailPage'))
const Admin = lazy(() => import('./pages/Admin'))
const FlashcardPlay = lazy(() => import('./pages/FlashcardPlay'))
const PracticePlay = lazy(() => import('./pages/PracticePlay'))
const ColumnPracticePlay = lazy(() => import('./pages/ColumnPracticePlay'))
const HybridPlay = lazy(() => import('./pages/HybridPlay'))
const Profile = lazy(() => import('./pages/Profile'))
const Stats = lazy(() => import('./pages/Stats'))
const Settings = lazy(() => import('./pages/Settings'))

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 60 * 1000,
      gcTime: 5 * 60 * 1000,
    },
  },
})

function AppContent() {
  const { user, isLoggedIn, isLoading, fetchMe, fetchAuthConfig, setUser, setGamify } = useAppStore()
  const queryClient = useQueryClient()

  useEffect(() => {
    fetchMe()
    fetchAuthConfig()

    // The homepage used to wait for /auth/me before Dashboard mounted and only
    // then start its API calls. On a high-latency connection that serialized
    // two round-trips. Prefetch the same React Query keys in parallel; the
    // cookie authorizes these calls, and logged-out visitors simply get a
    // harmless failed prefetch while Landing renders.
    if (window.location.pathname === '/') {
      const tzOffset = new Date().getTimezoneOffset()
      // Render last visit's homepage data immediately (stale), refresh behind it.
      void loadHomeCache().then((cache) => {
        if (!cache) return
        const staleAt = Date.now() - 10 * 60 * 1000
        if (cache.dashboard && !queryClient.getQueryData(['dashboard'])) {
          queryClient.setQueryData(['dashboard'], cache.dashboard, { updatedAt: staleAt })
          if (cache.dashboard.user) setUser(cache.dashboard.user)
          if (cache.dashboard.gamify) setGamify(cache.dashboard.gamify)
        }
        if (cache.roadmapDecks && !queryClient.getQueryData(['roadmapDecks']))
          queryClient.setQueryData(['roadmapDecks'], cache.roadmapDecks, { updatedAt: staleAt })
        if (cache.todayReview && !queryClient.getQueryData(['todayReview']))
          queryClient.setQueryData(['todayReview'], cache.todayReview, { updatedAt: staleAt })
        if (cache.globalFocus && !queryClient.getQueryData(['global-focus-summary']))
          queryClient.setQueryData(['global-focus-summary'], cache.globalFocus, { updatedAt: staleAt })
      })
      void queryClient.prefetchQuery({
        queryKey: ['dashboard'],
        queryFn: async () => {
          try {
            const res = await axios.get('/api/v1/dashboard/data')
            setUser(res.data.user)
            setGamify(res.data.gamify)
            saveHomeCache({ dashboard: res.data })
            return res.data
          } catch (e: unknown) {
            if ((e as { response?: { status?: number } })?.response?.status === 401) void clearHomeCache()
            throw e
          }
        },
        staleTime: 60 * 1000,
      })
      void queryClient.prefetchQuery({
        queryKey: ['roadmapDecks'],
        queryFn: async () => {
          const decks = (await axios.get('/api/v1/deck/roadmap/decks')).data?.decks || []
          saveHomeCache({ roadmapDecks: decks })
          return decks
        },
      })
      void queryClient.prefetchQuery({
        queryKey: ['todayReview'],
        queryFn: async () => {
          const data = (await axios.get('/api/v1/deck/today-review')).data
          saveHomeCache({ todayReview: data })
          return data
        },
      })
      void queryClient.prefetchQuery({
        queryKey: ['global-focus-summary'],
        queryFn: async () => {
          const data = (await axios.get('/api/v1/deck/global-focus/summary')).data
          saveHomeCache({ globalFocus: data })
          return data
        },
        staleTime: 15 * 1000,
      })
      void queryClient.prefetchQuery({
        queryKey: ['daily-summary', tzOffset],
        queryFn: async () => (await axios.get(`/api/v1/stats/daily-summary?tz_offset=${tzOffset}`)).data,
        staleTime: 30 * 1000,
      })
      void queryClient.prefetchQuery({
        queryKey: ['publicDashboardConfig'],
        queryFn: async () => (await axios.get('/api/v1/admin/dashboard-config/public')).data?.config || null,
        staleTime: 5 * 60 * 1000,
      })
      if (window.innerWidth >= 768) {
        void queryClient.prefetchQuery({
          queryKey: ['stats-heatmap'],
          queryFn: async () => (await axios.get('/api/v1/deck/stats/heatmap')).data,
          staleTime: 5 * 60 * 1000,
        })
        void queryClient.prefetchQuery({
          queryKey: ['stats-leaderboard', 'week'],
          queryFn: async () => (await axios.get('/api/v1/stats/leaderboard', { params: { time_filter: 'week' } })).data,
          staleTime: 60 * 1000,
        })
      }
    }
  }, [fetchMe, fetchAuthConfig, queryClient, setUser, setGamify])

  if (isLoading) {
    return (
      <PageLoadingScreen
        badge="VOCABURN"
        title="Preparing your workspace..."
        subtitle="Restoring your learning session"
        variant="auto"
        fullScreen
        showTips={false}
      />
    )
  }

  return (
    <Router>
      <Suspense fallback={
        <PageLoadingScreen
          badge="VOCABURN"
          title="Opening page..."
          subtitle="Loading interface & study tools"
          variant="auto"
          fullScreen
        />
      }>
        <ErrorBoundary>
          <Routes>
            {/* Public Auth Routes */}
            <Route path="/login" element={<Login />} />
            <Route path="/auth/callback" element={<Login />} />

            {/* Client Layout Routes (Protected / Guest Landing) */}
            <Route element={<Layout />}>
              <Route path="/" element={isLoggedIn ? <Dashboard /> : <Landing />} />
              <Route path="/dashboard" element={<Navigate to="/" replace />} />
              
              {/* Protected Routes (Authenticated only) */}
              <Route path="/decks" element={isLoggedIn ? <DecksPage /> : <Navigate to="/login" replace />} />
              <Route path="/decks/:id" element={isLoggedIn ? <DeckDetailPage /> : <Navigate to="/login" replace />} />
              <Route path="/profile" element={isLoggedIn ? <Profile /> : <Navigate to="/login" replace />} />
              <Route path="/stats" element={isLoggedIn ? <Stats /> : <Navigate to="/login" replace />} />
              <Route path="/settings" element={isLoggedIn ? <Settings /> : <Navigate to="/login" replace />} />
              <Route path="/roadmap" element={<Navigate to="/" replace />} />

              {/* Admin Control Panel */}
              <Route path="/admin/:tab?" element={isLoggedIn && user?.role === 'admin' ? <Admin /> : <Navigate to="/" replace />} />
            </Route>

            {/* Fullscreen Dedicated Study Views */}
            <Route path="/flashcard/:id" element={isLoggedIn ? <FlashcardPlay /> : <Navigate to="/login" replace />} />
            <Route path="/flashcard/:id/play" element={isLoggedIn ? <FlashcardPlay /> : <Navigate to="/login" replace />} />
            <Route path="/flashcard/:id/roadmap" element={isLoggedIn ? <FlashcardPlay /> : <Navigate to="/login" replace />} />
            <Route path="/practice/:id/hybrid" element={isLoggedIn ? <HybridPlay /> : <Navigate to="/login" replace />} />
            <Route path="/practice/:id/hybrid/play" element={isLoggedIn ? <HybridPlay /> : <Navigate to="/login" replace />} />
            <Route path="/practice/:id/columns" element={isLoggedIn ? <ColumnPracticePlay /> : <Navigate to="/login" replace />} />
            <Route path="/practice/:id/:subMode?" element={isLoggedIn ? <PracticePlay /> : <Navigate to="/login" replace />} />
            <Route path="/hybrid/:id" element={isLoggedIn ? <HybridPlay /> : <Navigate to="/login" replace />} />
            <Route path="/hybrid/:id/play" element={isLoggedIn ? <HybridPlay /> : <Navigate to="/login" replace />} />
            <Route path="/flashcard/:id/hybrid" element={isLoggedIn ? <HybridPlay /> : <Navigate to="/login" replace />} />

            {/* Catch-all Redirect */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ErrorBoundary>
      </Suspense>
    </Router>
  )
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppContent />
      <ToastContainer />
    </QueryClientProvider>
  )
}

export default App
