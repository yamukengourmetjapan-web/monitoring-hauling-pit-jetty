'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getSupabase, isSupabaseConfigured } from './supabase';
import type { Role } from './types';

interface AuthState {
  configured: boolean;
  email: string | null;
  role: Role;
  demo: boolean;
  loading: boolean;
  setDemoRole: (r: Role) => void;
  signOut: () => Promise<void>;
}
const Ctx = createContext<AuthState>({ configured: false, email: null, role: 'pm', demo: true, loading: false, setDemoRole: () => {}, signOut: async () => {} });
export const useAuth = () => useContext(Ctx);

const LS_ROLE = 'mh_demo_role';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [email, setEmail] = useState<string | null>(null);
  const [role, setRole] = useState<Role>('pm');
  const [loading, setLoading] = useState(true);
  const configured = isSupabaseConfigured;

  useEffect(() => {
    if (!configured) {
      try { setRole((localStorage.getItem(LS_ROLE) as Role) || 'admin_pengawas'); } catch { setRole('admin_pengawas'); }
      setLoading(false);
      return;
    }
    const sb = getSupabase();
    if (!sb) { setLoading(false); return; }
    sb.auth.getSession().then(async ({ data }) => {
      const user = data.session?.user;
      if (user) {
        setEmail(user.email ?? null);
        const { data: prof } = await sb.from('profiles').select('role').eq('id', user.id).single();
        if (prof?.role) setRole(prof.role as Role);
      }
      setLoading(false);
    });
    const { data: sub } = sb.auth.onAuthStateChange(async (_e, session) => {
      const user = session?.user;
      setEmail(user?.email ?? null);
      if (user) {
        const { data: prof } = await sb.from('profiles').select('role').eq('id', user.id).single();
        if (prof?.role) setRole(prof.role as Role);
      } else {
        // Sesi berakhir/null (logout / token kedaluwarsa): reset peran ke
        // 'pm' (lihat saja) — jangan biarkan peran checker/admin sebelumnya
        // menempel dan membuka form input untuk pengunjung berikutnya.
        setRole('pm');
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [configured]);

  const setDemoRole = (r: Role) => {
    setRole(r);
    try { localStorage.setItem(LS_ROLE, r); } catch { /* abaikan */ }
  };
  const signOut = async () => {
    const sb = getSupabase();
    if (sb) await sb.auth.signOut();
    setEmail(null);
    // Reset peran ke 'pm' (lihat saja) — jangan biarkan peran checker/admin
    // sebelumnya menempel setelah keluar.
    setRole('pm');
    try { localStorage.setItem(LS_ROLE, 'pm'); } catch { /* abaikan */ }
  };
  return <Ctx.Provider value={{ configured, email, role, demo: !configured, loading, setDemoRole, signOut }}>{children}</Ctx.Provider>;
}
