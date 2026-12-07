'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '../lib/auth';
import { ROLES } from '../lib/constants';

const LINKS = [
  { href: '/', label: 'Dashboard' },
  { href: '/peta', label: 'Peta Live' },
  { href: '/jalan', label: 'Kondisi Jalan' },
  { href: '/ritase', label: 'Checker Pit' },
  { href: '/timbangan', label: 'Jembatan Timbang' },
  { href: '/target', label: 'Impor Target' },
  { href: '/hse', label: 'HSE & Reminder' },
  { href: '/master', label: 'Master Data' },
  { href: '/pengaturan', label: 'Pengaturan & GPS' },
];

export default function Nav() {
  const path = usePathname();
  const { email, role, demo, setDemoRole, signOut, configured } = useAuth();
  return (
    <header className="topbar">
      <div>
        <b>Monitoring Hauling Pit–Jetty</b>
        <div className="sub">PT Lautan Hutan Lestari · Pit Durian → Jetty · Site Tangucin</div>
      </div>
      <nav className="nav">
        {LINKS.map((l) => (
          <Link key={l.href} href={l.href} className={path === l.href ? 'active' : ''}>{l.label}</Link>
        ))}
        {(!configured || !email) && <Link href="/login">Login</Link>}
        {configured && email && <a href="#" onClick={(e) => { e.preventDefault(); void signOut(); }}>Keluar ({email})</a>}
      </nav>
      <div style={{ fontSize: 12, color: '#94a3b8' }}>
        {demo ? (
          <label style={{ display: 'inline', margin: 0 }}>Peran (mode demo):{' '}
            <select value={role} onChange={(e) => setDemoRole(e.target.value as never)} style={{ width: 'auto', padding: '4px 6px' }}>
              {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        ) : (<span>{ROLES[role]} · {email ?? ''}</span>)}
      </div>
    </header>
  );
}
