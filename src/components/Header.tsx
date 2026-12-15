import { useState, useEffect } from 'react'
import { NotificationPanel } from './NotificationPanel'
import { useOnlineStatus } from '../lib/useOnlineStatus'
import { ThemeToggle } from './ThemeToggle'

export function Header({ onSelectTab, onToggleSidebar }: { onSelectTab?: (tab: string) => void, onToggleSidebar?: () => void }) {
  const [isNotificationOpen, setIsNotificationOpen] = useState(false)
  const [actionableCount, setActionableCount] = useState<number>(0)
  const [currentDate, setCurrentDate] = useState(new Date())
  const isOnline = useOnlineStatus()

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentDate(new Date())
    }, 60000)
    return () => clearInterval(timer)
  }, [])

  const formattedDate = currentDate.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  })

  return (
    <header className="fixed top-0 lg:left-[var(--sidebar-w)] left-0 right-0 h-16 sm:h-20 bg-white/75 backdrop-blur-xl border-b border-slate-200/70 z-40 flex items-center justify-between gap-3 px-3 sm:px-4 lg:px-8 transition-all">
      {/* Brand */}
      <div className="flex items-center gap-3 lg:gap-6 min-w-0 flex-1 max-w-xl">
        {onToggleSidebar && (
          <button 
            onClick={onToggleSidebar}
            aria-label="Open menu"
            className="lg:hidden w-11 h-11 -ml-1 text-slate-500 hover:text-slate-800 rounded-xl hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined text-[24px]">menu</span>
          </button>
        )}
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-bold text-base text-slate-900 tracking-tight truncate">SkyTrack Admin</span>
        </div>
      </div>

      {/* Right Header Utilities */}
      <div className="flex items-center gap-2 sm:gap-4 shrink-0">
        {/* Operational Date Pill */}
        <div className="hidden xl:flex items-center gap-2 text-slate-600 px-3.5 py-1.5 bg-white/80 rounded-full border border-slate-200/70 shadow-xs">
          <span className="material-symbols-outlined text-[17px] text-red-500">calendar_today</span>
          <span className="text-xs font-semibold text-slate-700">{formattedDate}</span>
        </div>

        {/* Connection status (real browser network state) */}
        <div
          className={`flex items-center gap-1.5 w-9 h-9 justify-center sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 rounded-full text-xs font-bold border ${
            isOnline ? 'bg-emerald-50 text-emerald-700 border-emerald-200/60' : 'bg-red-50 text-red-700 border-red-200/60'
          }`}
          role="status"
          title={isOnline ? 'Connected to the internet' : 'No internet connection: changes cannot be saved'}
        >
          <span className={`w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-red-500'}`}></span>
          <span className="sr-only sm:not-sr-only">{isOnline ? 'Online' : 'Offline'}</span>
        </div>

        <ThemeToggle />

        {/* Notification Bell */}
        <button
          className={`relative p-2 sm:p-2.5 text-slate-500 hover:text-slate-800 rounded-2xl border transition-all cursor-pointer ${isNotificationOpen ? 'bg-slate-50 border-slate-300 shadow-inner' : 'bg-white border-slate-200/70 shadow-xs hover:shadow-sm'}`}
          type="button"
          onClick={() => setIsNotificationOpen(!isNotificationOpen)}
          aria-label="View notifications and admin attention items"
        >
          <span className="material-symbols-outlined text-[20px]">notifications</span>
          {actionableCount > 0 ? (
            <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center ring-2 ring-white">
              {actionableCount > 9 ? '9+' : actionableCount}
            </span>
          ) : null}
        </button>

        {/* Admin Profile Pill */}
        {/* <div className="flex items-center gap-3 pl-2">
          <div className="flex flex-col text-right hidden sm:flex">
            <span className="text-xs font-bold text-slate-800 truncate max-w-[140px]">{displayName}</span>
            <span className="text-[11px] font-medium text-slate-400 truncate max-w-[140px]">{department}</span>
          </div>
          <div className="relative">
            <img
              alt="Profile"
              className="w-10 h-10 rounded-2xl object-cover ring-2 ring-white shadow-xs"
              src={employee?.avatar_url || "https://lh3.googleusercontent.com/aida/AEtjO1Wbv4ZJJ2bENB7yUzu3f8yZLJ3qoMa2or3jLPezI8ERPUU2A5ONrhGUb23Z30Un6TSiTcHcS5BshPCKR6W7RiFdB0ZewKxmmfsHNh5DPPOrF6mpDNvVLt3ptzz4YXrkVDIv8I-MXNNJB59lGVF8wDPuQE61FsE4jUt5IZFgGvBMNIkx3Z7FmG2AnKblADKv1CStQzk6kpA-NLCEsKEPOFct-ToNPg5xN8R69N99SqUrVY_cpQEF2UbebLGa"}
            />
            <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-emerald-500 rounded-full ring-2 ring-white"></span>
          </div>
        </div> */}
      </div>
      <NotificationPanel
        isOpen={isNotificationOpen}
        onClose={() => setIsNotificationOpen(false)}
        onSelectTab={onSelectTab}
        onCountUpdate={setActionableCount}
      />
    </header>
  )
}
