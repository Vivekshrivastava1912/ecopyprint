import React, { useState, useEffect } from 'react';
import { Printer, LogOut, ShieldCheck, Store } from 'lucide-react';
import { apiFetch, getToken, clearToken } from './api';
import LoginPage from './components/LoginPage';
import SuperAdminDashboard from './components/SuperAdminDashboard';
import ShopOwnerDashboard from './components/ShopOwnerDashboard';

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [inspectKioskId, setInspectKioskId] = useState(''); // Super admin can peek inside any shop

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }

    apiFetch('/api/auth/me')
      .then((data) => {
        if (data?.user) setUser(data.user);
      })
      .catch(() => {
        clearToken();
      })
      .finally(() => setLoading(false));
  }, []);

  const handleLogout = () => {
    clearToken();
    setUser(null);
    setInspectKioskId('');
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 mx-auto rounded-full border-4 border-slate-200 border-t-black animate-spin"></div>
          <p className="text-xs font-mono text-slate-500">Connecting to Ecopy Print Hub...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage onLoginSuccess={(loggedInUser) => setUser(loggedInUser)} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-md bg-black text-white flex items-center justify-center shrink-0">
              <Printer className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-base font-black tracking-tight font-mono text-slate-950">ECOPY PRINT</span>
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-200">
                  {user.role === 'SUPER_ADMIN' ? (
                    <>
                      <ShieldCheck className="w-3 h-3" /> SUPER ADMIN
                    </>
                  ) : (
                    <>
                      <Store className="w-3 h-3" /> SHOP: {user.kioskId}
                    </>
                  )}
                </span>
              </div>
              <p className="text-[10px] text-slate-500 truncate">
                {user.name} ({user.email})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {user.role === 'SUPER_ADMIN' && inspectKioskId && (
              <button
                onClick={() => setInspectKioskId('')}
                className="px-3 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-semibold text-slate-800 cursor-pointer"
              >
                ← Back to All Shops
              </button>
            )}
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {user.role === 'SUPER_ADMIN' && !inspectKioskId ? (
          <SuperAdminDashboard onInspectShop={(kioskId) => setInspectKioskId(kioskId)} />
        ) : (
          <ShopOwnerDashboard
            kioskIdOverride={user.role === 'SUPER_ADMIN' ? inspectKioskId : undefined}
            isSuperAdminView={user.role === 'SUPER_ADMIN'}
          />
        )}
      </main>
    </div>
  );
}
