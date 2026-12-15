export const fmtBytes = (b: number) =>
  b > 1e6 ? `${(b/1e6).toFixed(1)} MB` :
  b > 1e3 ? `${(b/1e3).toFixed(1)} KB` : `${b} B`;

export const fmtRtt   = (ms: number) => ms > 0 ? `${Math.round(ms)}ms` : "n/a";
export const rttColor  = (ms: number) =>
  ms > 300 ? "#EF4444" : ms > 100 ? "#F59E0B" : ms > 0 ? "#10B981" : "#8CA1B9";

export const fairSt = (fi: number) =>
  fi >= 0.9 ? { label:"HEALTHY",  color:"#10B981", bg:"#052E16" } :
  fi >= 0.7 ? { label:"WARNING",  color:"#F59E0B", bg:"#451A03" } :
              { label:"CRITICAL", color:"#EF4444", bg:"#450A0A" };

export const trafficBadge = (type: string) => ({
  STREAMING:       { bg:"#1E3A5F", color:"#60A5FA" },
  GAMING:          { bg:"#1A3320", color:"#4ADE80" },
  VOIP:            { bg:"#2D1B4E", color:"#C084FC" },
  "FILE TRANSFER": { bg:"#3D2000", color:"#FB923C" },
  BROWSING:        { bg:"#1E3A3A", color:"#2DD4BF" },
}[type] ?? { bg:"#1C2433", color:"#6B7FA3" });
