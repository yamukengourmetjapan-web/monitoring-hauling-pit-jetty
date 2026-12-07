'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { getSupabase, isSupabaseConfigured } from '../../lib/supabase';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setMsg(''); setBusy(true);
    const sb = getSupabase();
    if (!sb) { setMsg('Supabase belum dikonfigurasi. Di mode demo, ganti peran lewat pilihan di pojok kanan atas.'); setBusy(false); return; }
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) setMsg('Login gagal: ' + error.message);
    else router.push('/');
    setBusy(false);
  }

  return (
    <div className="card" style={{ maxWidth: 480, margin: '30px auto' }}>
      <h2>Login — Monitoring Hauling Pit-Jetty</h2>
      {isSupabaseConfigured ? (
        <form onSubmit={submit}>
          <label>Email</label>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="checker@lhl.co.id" />
          <label>Password</label>
          <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          <div style={{ marginTop: 14 }}><button className="btn" disabled={busy}>{busy ? 'Memeriksa…' : 'Masuk'}</button></div>
          {msg && <div className="alert err">{msg}</div>}
          <p className="muted">Akun dibuat Admin Pengawas di Supabase Auth, lalu peran diisi di tabel profiles (lihat README_DEPLOY.md). PM login dengan akun berperilaku view-only: form input diblokir.</p>
        </form>
      ) : (
        <div>
          <div className="alert warn">Supabase belum dikonfigurasi (env kosong). Ini mode demo: tidak ada login sungguhan. Pilih peran lewat dropdown di pojok kanan atas untuk mencoba tiap peran.</div>
          <p className="muted">Untuk produksi: isi NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_ANON_KEY di Netlify, lalu buat akun Admin Pengawas pertama (langkah di README_DEPLOY.md).</p>
        </div>
      )}
    </div>
  );
}
