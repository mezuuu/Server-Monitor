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

export interface BatteryStats {
  percentage: number;
  status: string;
  plugged: string;
  temperature: number | null;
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
  battery?: BatteryStats | null;
  history?: HistoryPoint[];
  disk: DiskStats | null;
  disks?: {
    data: DiskStats | null;
    sdcard: DiskStats | null;
  };
  pm2: Pm2Process[];
  apps?: DeployedApp[];
  tunnels_updated_at?: string | null;
  tunnels: TunnelEntry[];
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

export interface HealthCheckReport {
  ok: boolean;
  reachable: boolean;
  http_status: number;
  latency_ms: number;
  warnings: string[];
  checked_at: string;
}

export interface PreviewInfo {
  reachable: boolean;
  http_status: number;
  latency_ms: number;
  content_type: string;
  is_html: boolean;
  frame_allowed: boolean;
  title: string;
  description: string;
  snippet: string;
  warnings: string[];
  checked_at: string;
}

export interface DeployedApp {
  name: string;
  protected: boolean;
  mode: string;
  stack?: string;
  target?: string;
  port: number | null;
  source: string;
  repo_url?: string | null;
  branch?: string;
  subdir?: string;
  entry?: string;
  description?: string;
  install_cmd?: string;
  build_cmd?: string;
  output_dir?: string;
  start_cmd?: string;
  health_path?: string;
  auto_expose?: boolean;
  commit_hash?: string | null;
  commit_message?: string | null;
  status?: string;
  last_error?: string | null;
  health_check?: HealthCheckReport | null;
  deployed_at: string | null;
  pm2_status: string;
  pid?: number;
  cpu?: number;
  mem_mb: number;
  restarts?: number;
  uptime_sec?: number;
  public_url?: string | null;
}

export interface DeploymentRecord {
  id: string;
  status: string;
  stack: string;
  port: number;
  branch: string;
  commit_hash?: string | null;
  commit_message?: string | null;
  error?: string | null;
  created_at: string;
}

export interface ProjectDetail extends DeployedApp {
  last_logs: string[];
  deployments: DeploymentRecord[];
  env_text: string | null;
  expose_cmd: string | null;
}

export interface TokenPermissions {
  can_deploy: boolean;
  can_redeploy: boolean;
  can_edit_config: boolean;
  can_control_service: boolean;
  can_expose_tunnel: boolean;
  can_delete_project: boolean;
}

export interface AuthSession {
  role: "root" | "deploy";
  token_id: string | null;
  label: string;
  status: string;
  bound_project: string | null;
  permissions: TokenPermissions;
  can_deploy_now: boolean;
}

export interface TokenRecord {
  id: string;
  label: string;
  token: string;
  status: "available" | "bound" | "restricted" | "revoked";
  revoked: boolean;
  used: boolean;
  bound_project: string | null;
  created_at: string;
  used_at: string | null;
  released_at: string | null;
  permissions: TokenPermissions;
}

export interface TokensListResponse {
  ok: boolean;
  root: {
    configured: boolean;
    masked: string | null;
    role: "root";
    status: string;
  };
  tokens: TokenRecord[];
  error?: string;
}

export interface DeployResponse {
  ok: boolean;
  error?: string;
  local_url?: string;
  public_url?: string | null;
  expose_cmd?: string;
  token_consumed?: boolean;
  token_bound_project?: string | null;
  health_check?: HealthCheckReport | null;
  logs?: string[];
  app?: {
    name: string;
    mode: string;
    port: number;
    source: string;
    deployed_at: string;
  };
}
