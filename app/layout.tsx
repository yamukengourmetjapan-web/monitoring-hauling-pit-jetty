import type { ReactNode } from 'react';
import { AuthProvider } from '../lib/auth';
import Nav from '../components/Nav';
import './globals.css';

export const metadata = {
  title: 'Monitoring Hauling Pit-Jetty — PT Lautan Hutan Lestari',
  description: 'Dashboard realtime produksi hauling Pit Durian ke Jetty: checker, timbangan, HSE, GPS.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body>
        <AuthProvider>
          <Nav />
          <main className="wrap">{children}</main>
          <footer className="footer">
            Monitoring Hauling Pit–Jetty · PT Lautan Hutan Lestari · Waktu tampil WIB (Asia/Jakarta) ·
            GPS saja tidak mendeteksi lubang jalan — segmen jalan mengukur kecepatan &amp; berhenti.
          </footer>
        </AuthProvider>
      </body>
    </html>
  );
}
