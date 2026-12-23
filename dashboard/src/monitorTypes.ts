export interface Flow {
  key: string; src_ip: string; dst_ip: string;
  src_port: number; dst_port: number;
  bytes: number; packets: number;
  avg_rtt_ms: number; max_rtt_ms: number;
  bufferbloat: boolean; is_hog: boolean;
  traffic_type: string; confidence: number; reason: string;
  // TCP congestion state machine fields
  tcp_state: string;
  tcp_state_color: string;
  bytes_in_flight: number;
  retransmissions: number;
  fast_recoveries: number;
  timeouts_count: number;
  time_slow_start: number;
  time_cong_avoid: number;
  time_fast_recovery: number;
  cwnd_history: [number, number, string][]; // [t, bif_kb, state]
}

export interface Host {
  ip: string; ttl: number; hops: number;
  os_guess: string; proximity: string; packets: number;
}

export interface Snapshot {
  timestamp: number; fairness_index: number;
  avg_bps?: number | null;
  total_flows: number; worst_hog: string; hog_percent: number;
  flows: Flow[]; hosts: Host[];
  replay?: boolean; anomaly_active?: boolean;
  replay_progress?: number; replay_total?: number;
  replay_id?: string; phase?: string;
}

export interface Recording {
  id: string; label: string;
  severity: "medium" | "high" | "critical";
  events: number; duration: number;
  max_rtt: number; saved_at: number;
}

export interface HistoryPoint { t: string; rtt: number; fair: number; }
