import { useEffect, lazy, Suspense } from 'react'
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useAppStore } from './store/useAppStore'
import Landing from './pages/Landing'
import Login from './pages/Login'
import Layout from './components/Layout'
import Dashboard from './pages/Dashboard'
import { ErrorBoundary } from './components/common/ErrorBoundary'
import { ToastContainer } from './components/common/ToastContainer'

// Lazy loaded secondary page components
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
  const { user, isLoggedIn, isLoading, fetchMe, fetchAuthConfig } = useAppStore()

  useEffect(() => {
    fetchMe()
    fetchAuthConfig()
  }, [fetchMe, fetchAuthConfig])

  if (isLoading) {
    return (
      <div className="min-h-[100dvh] bg-[#f8fafc] flex flex-col items-center justify-center font-sans">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-orange-500 to-amber-500 flex items-center justify-center shadow-md shadow-orange-500/20 animate-pulse">
            <div className="w-4 h-4 rounded-full border-2 border-white/40 border-t-white animate-spin" />
          </div>
          <span className="text-xs font-bold text-slate-400 tracking-wide">Vocaburn</span>
        </div>
      </div>
    )
  }

  return (
    <Router>
      <Suspense fallback={
        <div className="min-h-screen bg-[#f8fafc] dark:bg-[#0b0f19] text-slate-800 dark:text-white flex items-center justify-center font-sans">
          <div className="flex flex-col items-center gap-4">
            <div className="w-10 h-10 rounded-full border-4 border-indigo-500/20 border-t-indigo-500 animate-spin" />
            <span className="text-slate-500 dark:text-gray-400 text-xs font-semibold uppercase tracking-widest font-sans">Loading Page...</span>
          </div>
        </div>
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
