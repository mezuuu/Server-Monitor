export interface DiskStats {
  size: string;
  used: string;
  avail: string;
  use_pct: string;
  use_pct_num?: number;
}

export interface Pm2Process {
  name: string;
  status: string;
  pid: number;
  cpu: number;
  mem_mb: number;
  restarts: number;
  uptime_sec?: number;
}

export interface TunnelEntry {
  service?: string;
  local_target?: string;
  port?: number;
  public_url?: string;
  mode?: string;
  status?: string;
  updated_at?: string;
}

export interface TaskItem {
  id?: string;
  owner?: string;
  title?: string;
  status?: string;
  notes?: string;
}

export interface NetworkStats {
  inbound_kbps: number;
  outbound_kbps: number;
  inbound_mbps: number;
  outbound_mbps: number;
  total_rx_mb: number;
  total_tx_mb: number;
  interfaces: string[];
}

export interface HistoryPoint {
  ts: number;
  load1: number;
  load_pct: number;
  ram_pct: number;
  ram_used_mb: number;
  net_in_kbps: number;
  net_out_kbps: number;
}

export interface OverviewResponse {
  status: string;
  device: string;
  arch: string;
  platform: string;
  hostname?: string;
  node_version: string;
  timestamp: string;
  uptime_sec: number;
  cpu: {
    cores: number;
    loadavg: number[];
    load_pct?: number;
    pm2_cpu_sum?: number;
  };
  memory: {
    total_mb: number;
    used_mb: number;
    free_mb: number;
    cached_mb?: number;
    buffers_mb?: number;
    used_pct: number;
    swap_total_mb?: number;
    swap_used_mb?: number;
    swap_free_mb?: number;
    swap_pct?: number;
  };
  network?: NetworkStats;
  history?: HistoryPoint[];
  disk: DiskStats | null;
  disks?: {
    data: DiskStats | null;
    sdcard: DiskStats | null;
  };
  pm2: Pm2Process[];
  tunnels_updated_at?: string | null;
  tunnels: TunnelEntry[];
  tasks: TaskItem[];
  controls?: {
    restart_enabled: boolean;
    deploy_enabled?: boolean;
    allowed_services: string[];
  };
}

export interface LogsResponse {
  ok: boolean;
  service: string;
  lines: number;
  source: string;
  content: string;
  error?: string;
}

export interface DeployedApp {
  name: string;
  protected: boolean;
  mode: string;
  port: number | null;
  source: string;
  deployed_at: string | null;
  pm2_status: string;
  mem_mb: number;
}

export interface DeployResponse {
  ok: boolean;
  error?: string;
  local_url?: string;
  expose_cmd?: string;
  token_consumed?: boolean;
  logs?: string[];
  app?: {
    name: string;
    mode: string;
    port: number;
    source: string;
    deployed_at: string;
  };
}
