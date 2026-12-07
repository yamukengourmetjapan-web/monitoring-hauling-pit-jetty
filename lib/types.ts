// Tipe data aplikasi. Kolom-kolom ini sama dengan supabase/schema.sql.
export type Role = 'admin_pengawas' | 'checker_pit' | 'checker_timbangan' | 'pm';

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  role: Role;
}

export interface Trip {
  id: string;
  surat_jalan: string;
  trip_date: string;
  shift: string;
  vendor_name: string;
  dt_code: string;
  dt_capacity_ton: number;
  driver_name: string;
  seam: string;
  quality: string;
  excavator_code: string;
  jam_masuk_tambang: string | null;
  jam_keluar_tambang: string | null;
  dumping_location: string | null;
  status: 'OPEN' | 'CLOSE';
  loading_h: number | null;
  haul_loaded_h: number | null;
  dumping_h: number | null;
  return_empty_h: number | null;
  netto_ton: number | null;
  weighed_at?: string | null;
  weighed_by_name?: string | null;
  is_seed: boolean;
  created_at: string;
}

export interface Reminder {
  id: string;
  type: 'OVERWEIGHT' | 'OVERSPEED';
  dt_code: string;
  driver_name: string;
  vendor_name: string;
  message: string;
  status: 'BARU' | 'DIBACA' | 'DITINDAKLANJUTI';
  created_at: string;
}

export interface OverspeedEvent {
  id: string;
  dt_code: string;
  driver_name: string;
  vendor_name: string;
  zone: string;
  speed_kmh: number;
  limit_kmh: number;
  duration_s: number;
  location: string | null;
  created_at: string;
}

export interface GpsPollResult {
  status: 'ok' | 'not_configured' | 'error';
  positions_saved: number;
  overspeed_detected: number;
  message: string;
  checked_at: string;
}
