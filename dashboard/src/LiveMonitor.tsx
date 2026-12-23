import { useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fairSt, fmtBytes, fmtRtt, rttColor, trafficBadge } from "./display";
import type { HistoryPoint, Snapshot } from "./monitorTypes";
import { Card, CardHeader, Metric } from "./panels";
import { TCPInternalsPanel, TCPStateBadge } from "./TcpDetails";

export default function LiveMonitor({ data, history, expandedFlow, setExpandedFlow }: {
  data: Snapshot;
  history: HistoryPoint[];
  expandedFlow: string | null;
  setExpandedFlow: (flowKey: string | null) => void;
}) {
  const flows  = data?.flows  ?? [];
  const [search, setSearch] = useState("");
  const [traffic, setTraffic] = useState("");
  const [sort, setSort] = useState("default");
  const trafficTypes = Array.from(new Set(flows.map(flow => flow.traffic_type))).sort();
  const query = search.trim().toLowerCase();
  const visibleFlows = flows.filter(flow =>
    (!traffic || flow.traffic_type === traffic) &&
    [flow.src_ip + ":" + flow.src_port, flow.dst_ip + ":" + flow.dst_port, flow.traffic_type]
      .some(value => value.toLowerCase().includes(query))
  );
  if (sort === "rtt") visibleFlows.sort((a, b) => b.avg_rtt_ms - a.avg_rtt_ms);
  if (sort === "bytes") visibleFlows.sort((a, b) => b.bytes - a.bytes);
  if (sort === "packets") visibleFlows.sort((a, b) => b.packets - a.packets);
  const hosts  = data?.hosts  ?? [];
  const fi     = data?.fairness_index ?? 1;
  const st     = fairSt(fi);
  const maxRtt = flows.reduce((m,f)=>f.avg_rtt_ms>m?f.avg_rtt_ms:m, 0);
  const barData = flows.filter(f=>f.avg_rtt_ms>0).map(f=>({
    name:`${f.dst_ip}:${f.dst_port}`.slice(-18), rtt:Math.round(f.avg_rtt_ms), hog:f.is_hog }));

  return (
    <div style={{ animation:"fadeIn .3s ease" }}>

      <div className="metric-grid">
        <Metric label="Bandwidth fairness" value={fi.toFixed(3)} color={st.color}
          detail={data.total_flows > 0 ? `${st.label.toLowerCase()} · 1.000 is evenly shared` : "Awaiting traffic"} progress={fi} />
        <Metric label="Worst average RTT" value={maxRtt > 0 ? fmtRtt(maxRtt) : "—"}
          color={rttColor(maxRtt)}
          detail={maxRtt === 0 ? "Awaiting an RTT sample" : maxRtt > 300 ? "Severe latency" : maxRtt > 100 ? "Elevated latency" : "Within dashboard threshold"} />
        <Metric label="Tracked flows" value={data.total_flows} detail={data.avg_bps == null
          ? "TCP connections observed"
          : (data.avg_bps >= 1e6 ? (data.avg_bps / 1e6).toFixed(2) + " Mbps" : (data.avg_bps / 1e3).toFixed(1) + " kbps") + " capture average"} />
        <Metric label="Top flow by bytes" value={`${(data.hog_percent ?? 0).toFixed(1)}%`}
          detail={data.worst_hog || "Awaiting traffic"} />
      </div>

      <div className="live-charts">
      {/* RTT history */}
      {history.length > 2 && (
        <Card style={{ marginBottom:20 }}>
          <CardHeader title="RTT over time" sub="Highest average connection RTT in each snapshot."/>
          <div style={{ padding:"14px 18px" }}>
            <ResponsiveContainer width="100%" height={224}>
              <AreaChart data={history}>
                <defs>
                  <linearGradient id="lG" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--fair)" stopOpacity={0.4}/>
                    <stop offset="95%" stopColor="var(--fair)" stopOpacity={0}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--line)"/>
                <XAxis dataKey="t" tick={{ fontSize:10, fill:"var(--muted)" }}/>
                <YAxis tick={{ fontSize:10, fill:"var(--muted)" }} unit="ms"/>
                <Tooltip contentStyle={{ background:"var(--canvas)", border:"1px solid var(--line)", borderRadius:6, fontSize:12 }}
                  formatter={(v) => [`${typeof v === "number" ? Math.round(v) : 0}ms`, "RTT"]}/>
                <Area type="monotone" dataKey="rtt" stroke="var(--fair)" strokeWidth={2} fill="url(#lG)"/>
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {/* RTT per flow */}
      {barData.length > 0 && (
        <Card style={{ marginBottom:20 }}>
          <CardHeader title="RTT per connection" sub="Average RTT by destination. Red marks a flagged flow."/>
          <div style={{ padding:"14px 18px" }}>
            <ResponsiveContainer width="100%" height={224}>
              <BarChart data={barData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--line)"/>
                <XAxis dataKey="name" tick={{ fontSize:10, fill:"var(--muted)" }}/>
                <YAxis tick={{ fontSize:10, fill:"var(--muted)" }} unit="ms"/>
                <Tooltip contentStyle={{ background:"var(--canvas)", border:"1px solid var(--line)", borderRadius:6, fontSize:12 }}
                  formatter={(v) => [`${typeof v === "number" ? Math.round(v) : 0}ms`, "Avg RTT"]}/>
                <Bar dataKey="rtt" radius={[4,4,0,0]}>
                  {barData.map((e,i)=><Cell key={i} fill={e.hog?"#EF4444":"var(--fair)"}/>)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      </div>

      {/* Flow table with TCP state + expandable internals */}
      {flows.length > 0 && (
        <Card style={{ marginBottom:20 }}>
          <CardHeader
            title="Active TCP connections"
            sub="Open a connection to inspect its inferred congestion state and bytes in flight."
          />
          <div className="table-controls">
            <label>Search <input type="search" placeholder="IP address, port, or type" value={search}
              onChange={event => setSearch(event.target.value)} /></label>
            <label>Traffic <select value={traffic} onChange={event => setTraffic(event.target.value)}>
              <option value="">All types</option>
              {traffic && !trafficTypes.includes(traffic) && <option value={traffic}>{traffic}</option>}
              {trafficTypes.map(type => <option key={type}>{type}</option>)}
            </select></label>
            <label>Sort by <select value={sort} onChange={event => setSort(event.target.value)}>
              <option value="default">Default order</option>
              <option value="rtt">Highest RTT</option>
              <option value="bytes">Most bytes</option>
              <option value="packets">Most packets</option>
            </select></label>
            <span>{visibleFlows.length} of {flows.length} connections</span>
          </div>
          {visibleFlows.length === 0 && <p className="table-empty">No connections match these filters.</p>}
          <div style={{ overflowX:"auto" }}>
            <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
              <thead>
                <tr style={{ background:"var(--canvas)" }}>
                  {["Destination","Bytes","Packets","Avg RTT","Bufferbloat","TCP State","Type","Status",""].map(h=>(
                    <th key={h} style={{ padding:"8px 14px", textAlign:"left", whiteSpace:"nowrap",
                      color:"var(--muted)", fontWeight:500, fontSize:11, borderBottom:"1px solid var(--line)" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleFlows.map((flow)=>{
                  const tb  = trafficBadge(flow.traffic_type);
                  const exp = expandedFlow === flow.key;
                  return [
                    <tr key={flow.key} className="flow-row" onClick={()=>setExpandedFlow(exp?null:flow.key)}
                      style={{ borderTop:"1px solid var(--line)",
                        background:flow.is_hog?"var(--alert-surface)":exp?"var(--panel)":"transparent",
                        cursor:"pointer" }}>
                      <td style={{ padding:"9px 14px", fontFamily:"'JetBrains Mono'", fontSize:11, color:"var(--muted)" }}>{flow.dst_ip}:{flow.dst_port}</td>
                      <td style={{ padding:"9px 14px", fontFamily:"'JetBrains Mono'", fontSize:11, color:"var(--text)" }}>{fmtBytes(flow.bytes)}</td>
                      <td style={{ padding:"9px 14px", fontFamily:"'JetBrains Mono'", fontSize:11, color:"var(--text)" }}>{flow.packets}</td>
                      <td style={{ padding:"9px 14px", fontFamily:"'JetBrains Mono'", fontSize:11, color:rttColor(flow.avg_rtt_ms) }}>{fmtRtt(flow.avg_rtt_ms)}</td>
                      <td style={{ padding:"9px 14px" }}>
                        {flow.bufferbloat
                          ? <span style={{ color:"#EF4444", fontSize:11, fontWeight:600 }}>⚠ YES</span>
                          : <span style={{ color:"#10B981", fontSize:11 }}>no</span>}
                      </td>
                      <td style={{ padding:"9px 14px" }}><TCPStateBadge state={flow.tcp_state}/></td>
                      <td style={{ padding:"9px 14px" }}>
                        <span style={{ background:tb.bg, color:tb.color, padding:"2px 8px", borderRadius:4, fontSize:10, fontWeight:600 }}>{flow.traffic_type}</span>
                      </td>
                      <td style={{ padding:"9px 14px" }}>
                        {flow.is_hog
                          ? <span style={{ background:"#450A0A", color:"#EF4444", padding:"2px 8px", borderRadius:4, fontSize:10, fontWeight:700 }}>HOG</span>
                          : <span style={{ background:"#052E16", color:"#10B981", padding:"2px 8px", borderRadius:4, fontSize:10, fontWeight:600 }}>OK</span>}
                      </td>
                      <td style={{ padding:"9px 14px", color:"var(--muted)", fontSize:12 }}><button type="button" className="flow-toggle" aria-expanded={exp}
                        aria-label={`TCP details for ${flow.dst_ip}:${flow.dst_port}`}
                        onClick={event => { event.stopPropagation(); setExpandedFlow(exp ? null : flow.key); }}>
                        {exp ? "▴" : "▾"}
                      </button></td>
                    </tr>,
                    exp && <tr key={`${flow.key}-tcp`} style={{ borderTop:"1px solid var(--line)" }}>
                      <td colSpan={9} style={{ padding:0 }}>
                        <TCPInternalsPanel flow={flow}/>
                      </td>
                    </tr>
                  ];
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* topology */}
      {hosts.length > 0 && (
        <Card>
          <CardHeader title="Network topology" sub="Estimated hop counts and OS guesses from observed TTL values."/>
          <div style={{ overflowX:"auto" }}>
            <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
              <thead>
                <tr style={{ background:"var(--canvas)" }}>
                  {["Host IP","TTL","Hops","OS guess","Where"].map(h=>(
                    <th key={h} style={{ padding:"8px 14px", textAlign:"left", color:"var(--muted)", fontWeight:500, fontSize:11, borderBottom:"1px solid var(--line)" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...hosts].sort((a,b)=>a.hops-b.hops).map(host =>{
                  const hc = host.hops<=1?"#10B981":host.hops<=8?"var(--fair)":"#F59E0B";
                  return (
                    <tr key={host.ip} style={{ borderTop:"1px solid var(--line)" }}>
                      <td style={{ padding:"9px 14px", fontFamily:"'JetBrains Mono'", fontSize:11, color:"var(--muted)" }}>{host.ip}</td>
                      <td style={{ padding:"9px 14px", fontFamily:"'JetBrains Mono'", fontSize:11, color:"var(--text)" }}>{host.ttl}</td>
                      <td style={{ padding:"9px 14px" }}>
                        <span style={{ background:"var(--panel)", color:hc, padding:"2px 10px", borderRadius:4, fontSize:10, fontWeight:700, fontFamily:"'JetBrains Mono'" }}>
                          {host.hops} {host.hops===1?"hop":"hops"}
                        </span>
                      </td>
                      <td style={{ padding:"9px 14px", fontSize:11, color:"var(--text)" }}>{host.os_guess}</td>
                      <td style={{ padding:"9px 14px", fontSize:11, color:"var(--muted)" }}>{host.proximity}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {flows.length===0 && hosts.length===0 && (
        <div className="empty-state">
          <strong>Waiting for TCP traffic</strong>
          <p>Generate traffic on the monitored interface to populate the charts.</p>
        </div>
      )}
    </div>
  );
}
