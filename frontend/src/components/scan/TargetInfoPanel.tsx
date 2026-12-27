import { useLanguage } from "../../i18n";
import { interpolate } from "../../i18n/catalog";
import type { Target, WebEndpoint, TlsCert } from "../../api/types";
import { CopyButton } from "../ui";

interface Props {
  target: Target;
  compact?: boolean;
}

const ROS_BADGE: Record<string, string> = {
  "1": "bg-yellow-900 text-yellow-300",
  "2": "bg-blue-900 text-blue-300",
};

const SEV_HTTP: Record<number, string> = {
  200: "text-green-400",
  401: "text-yellow-400",
  403: "text-orange-400",
  404: "text-gray-400",
  500: "text-red-400",
};

function httpColor(status: number) {
  return SEV_HTTP[status] ?? "text-gray-300";
}

function ServiceTable({ services }: { services: Record<string, { service: string; product: string; version: string }> }) {
  const { text } = useLanguage();
  const entries = Object.entries(services).sort(([a], [b]) => Number(a) - Number(b));
  if (entries.length === 0) return null;
  return (
    <table className="w-full text-xs mt-1">
      <thead>
        <tr className="text-gray-500 text-[10px]">
          <th className="text-left py-0.5 pr-3">{text.port}</th>
          <th className="text-left py-0.5 pr-3">{text.networkService}</th>
          <th className="text-left py-0.5">{text.version}</th>
        </tr>
      </thead>
      <tbody>
        {entries.map(([port, svc]) => (
          <tr key={port} className="border-t border-surface-700">
            <td className="py-0.5 pr-3 font-mono text-green-400">{port}</td>
            <td className="py-0.5 pr-3 text-gray-300">{svc.service || "—"}</td>
            <td className="py-0.5 text-gray-500">
              {[svc.product, svc.version].filter(Boolean).join(" ") || "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function WebEndpointList({ endpoints }: { endpoints: WebEndpoint[] }) {
  if (endpoints.length === 0) return null;
  return (
    <div className="space-y-1 mt-1">
      {endpoints.map((e) => (
        <div key={e.port} className="flex items-start gap-2 text-xs">
          <span className={`font-mono font-bold ${httpColor(e.status)}`}>{e.status}</span>
          <span className="text-gray-400 font-mono break-all">{e.url}</span>
          {e.auth && (
            <span className="px-1 rounded text-[10px] bg-orange-900 text-orange-300 shrink-0">AUTH</span>
          )}
          {e.server && <span className="text-gray-500 shrink-0">{e.server}</span>}
          {e.title && <span className="text-gray-600 italic truncate">{e.title}</span>}
        </div>
      ))}
    </div>
  );
}

function TlsCertList({ certs }: { certs: TlsCert[] }) {
  const { text } = useLanguage();
  return (
    <div className="space-y-1.5 mt-1">
      {certs.map((c) => (
        <div key={c.port} className="border-l-2 border-purple-700 pl-2 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-purple-300">:{c.port}</span>
            <span className="font-mono text-gray-200">{c.subject_cn ?? "—"}</span>
            {c.self_signed && (
              <span className="text-[9px] px-1 rounded bg-orange-900 text-orange-300 font-bold">{text.tlsSelfSigned}</span>
            )}
            {c.expired && (
              <span className="text-[9px] px-1 rounded bg-red-900 text-red-300 font-bold">{text.tlsExpired}</span>
            )}
          </div>
          <div className="text-[10px] text-gray-500">
            {text.tlsIssuer} {c.issuer_cn ?? "—"} {text.tlsExpiry} {c.not_after ?? "—"}
          </div>
          {c.san.length > 0 && (
            <div className="text-[10px] text-gray-500 truncate" title={c.san.join(", ")}>
              SAN: {c.san.slice(0, 4).join(", ")}{c.san.length > 4 ? ` +${c.san.length - 4}` : ""}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export default function TargetInfoPanel({ target, compact = false }: Props) {
  const { language, text } = useLanguage();
  const format = new Intl.NumberFormat(language);
  const rosV = target.ros_version;
  const hasSvcs = target.services_json && Object.keys(target.services_json).length > 0;
  const hasWeb = target.web_info && target.web_info.length > 0;
  const hasOs = !!target.os_info?.name;
  const x = target.extra_info ?? null;
  const hasIdentity = !!(x && (x.mac || x.rdns || x.rtt_ms !== undefined || x.ttl !== undefined));
  const hasTls = !!(x?.tls && x.tls.length > 0);

  return (
    <div className={`space-y-3 ${compact ? "text-xs" : "text-sm"}`}>
      {/* Network */}
      <section>
        <h4 className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">{text.networkHeading}</h4>
        <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
          <span className="text-gray-400">IP</span>
          <span className="font-mono text-green-400 inline-flex items-center gap-1.5 group">
            {target.ip}
            <CopyButton value={target.ip} label={text.copyIp} className="opacity-0 group-hover:opacity-100" size={11} />
          </span>
          {target.hostname && (
            <>
              <span className="text-gray-400">Hostname</span>
              <span className="text-gray-200">{target.hostname}</span>
            </>
          )}
          {hasOs && (
            <>
              <span className="text-gray-400">{text.osShort}</span>
              <span className="text-gray-200">
                {target.os_info!.name}
                <span className="text-gray-500 ml-1">({target.os_info!.accuracy}%)</span>
              </span>
            </>
          )}
          {target.open_ports.length > 0 && (
            <>
              <span className="text-gray-400">{text.ports}</span>
              <span className="font-mono text-gray-300">{target.open_ports.join(", ")}</span>
            </>
          )}
        </div>
      </section>

      {/* L2 identification + metrics */}
      {hasIdentity && (
        <section>
          <h4 className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">{text.identification}</h4>
          <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
            {x!.mac && (
              <>
                <span className="text-gray-400">MAC</span>
                <span className="font-mono text-cyan-400 break-all">
                  {x!.mac}
                  {x!.mac_vendor && (
                    <span className="text-gray-500 ml-1">({x!.mac_vendor})</span>
                  )}
                </span>
              </>
            )}
            {x!.rdns && (
              <>
                <span className="text-gray-400">rDNS</span>
                <span className="font-mono text-gray-200 break-all">{x!.rdns}</span>
              </>
            )}
            {x!.rtt_ms !== undefined && (
              <>
                <span className="text-gray-400">RTT</span>
                <span className="font-mono text-gray-300">{x!.rtt_ms} ms</span>
              </>
            )}
            {x!.ttl !== undefined && (
              <>
                <span className="text-gray-400">TTL</span>
                <span className="font-mono text-gray-300">
                  {x!.ttl}
                  {x!.ttl_family && <span className="text-gray-500 ml-1">({x!.ttl_family})</span>}
                </span>
              </>
            )}
          </div>
        </section>
      )}

      {/* ROS */}
      <section>
        <h4 className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">ROS</h4>
        <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
          <span className="text-gray-400">{text.version}</span>
          <span>
            {rosV && rosV !== "unknown" ? (
              <span className={`px-1.5 py-0.5 rounded text-xs ${ROS_BADGE[rosV]}`}>ROS {rosV}</span>
            ) : (
              <span className="text-gray-500">{text.unknownVersion}</span>
            )}
          </span>
          {target.ros_domain_id != null && (
            <>
              <span className="text-gray-400">{text.domainId}</span>
              <span className="font-mono text-gray-300">{target.ros_domain_id}</span>
            </>
          )}
          {target.master_uri && (
            <>
              <span className="text-gray-400">Master URI</span>
              <span className="font-mono text-blue-400 text-[10px] break-all inline-flex items-center gap-1.5 group">
                {target.master_uri}
                <CopyButton value={target.master_uri} label={text.copyMasterUri} className="opacity-0 group-hover:opacity-100" size={10} />
              </span>
            </>
          )}
        </div>
      </section>

      {/* Network services */}
      {hasSvcs && !compact && (
        <section>
          <h4 className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">
            {text.graphServices} ({Object.keys(target.services_json!).length})
          </h4>
          <ServiceTable services={target.services_json!} />
        </section>
      )}

      {/* Web */}
      {hasWeb && (
        <section>
          <h4 className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">
            Web ({target.web_info!.length})
          </h4>
          <WebEndpointList endpoints={target.web_info!} />
        </section>
      )}

      {/* TLS certs */}
      {hasTls && !compact && (
        <section>
          <h4 className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">
            {text.tlsCertificates} ({x!.tls!.length})
          </h4>
          <TlsCertList certs={x!.tls!} />
        </section>
      )}

      {/* Graph */}
      {target.graph_json && (
        <section>
          <h4 className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">{text.rosGraph}</h4>
          <div className="text-xs text-gray-400">
            {interpolate(text.graphCounts, {
              nodes: format.format(target.graph_json.nodes.length),
              topics: format.format(target.graph_json.topics.length),
              services: format.format(target.graph_json.services.length),
            })}
          </div>
        </section>
      )}
    </div>
  );
}
