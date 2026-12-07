/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // pdfkit HARUS tetap external (tidak di-bundle webpack): pdfkit membaca file
  // data font AFM-nya dari disk saat runtime (fs.readFileSync). Kalau di-bundle,
  // build gagal di "Collecting page data" (readFileSync menerima URL, bukan path).
  experimental: {
    serverComponentsExternalPackages: ['pdfkit'],
  },
  // Supabase URL/key dibaca dari env saat runtime; build tidak butuh key asli.
  env: {
    NEXT_PUBLIC_APP_NAME: 'Monitoring Hauling Pit-Jetty',
  },
};
module.exports = nextConfig;
