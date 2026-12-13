// Outbound-fetch guard for Client ID Metadata Documents: only public unicast
// addresses may be contacted. The check runs inside the socket's DNS lookup,
// so the address that is checked is the address that is connected to (no
// DNS-rebinding gap).

import { BlockList, isIP, type LookupFunction } from "node:net";
import { lookup as dnsLookup } from "node:dns";
import https from "node:https";

// Separate lists: Node matches IPv4 addresses against IPv4-mapped IPv6 rules,
// so one shared list would block every IPv4 address.
const blocked4 = new BlockList();
const blocked6 = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, incl. 169.254.169.254 metadata
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.88.99.0", 24], // 6to4 relay
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
] as const) {
  blocked4.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  ["::ffff:0:0", 96], // IPv4-mapped
  ["64:ff9b::", 96], // NAT64
  ["64:ff9b:1::", 48], // local NAT64
  ["100::", 64], // discard
  ["2001::", 23], // IETF protocol assignments (Teredo etc.)
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["fec0::", 10], // site-local (deprecated)
  ["ff00::", 8], // multicast
] as const) {
  blocked6.addSubnet(net, prefix, "ipv6");
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked4.check(address, "ipv4");
  if (family === 6) {
    const lower = address.toLowerCase();
    if (/^::ffff:\d+\.\d+\.\d+\.\d+$/.test(lower)) return false; // IPv4-mapped, dotted form
    return !blocked6.check(lower, "ipv6");
  }
  return false;
}

type BasicLookup = (
  hostname: string,
  options: { all: true },
  cb: (err: NodeJS.ErrnoException | null, addresses: { address: string; family: number }[]) => void,
) => void;

/** Wraps a DNS lookup so that any non-public result fails the connection. */
export function guardedLookup(resolve: BasicLookup = dnsLookup as unknown as BasicLookup): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { all: true }, (err, addresses) => {
      if (err) return callback(err, "", 0);
      if (addresses.length === 0 || !addresses.every((a) => isPublicAddress(a.address))) {
        const e: NodeJS.ErrnoException = new Error("address not allowed");
        e.code = "EADDRNOTALLOWED";
        return callback(e, "", 0);
      }
      if ((options as { all?: boolean }).all) {
        return (callback as unknown as (e: null, a: typeof addresses) => void)(null, addresses);
      }
      const first = addresses[0] as { address: string; family: number };
      callback(null, first.address, first.family);
    });
  };
}

export interface SmallResponse {
  status: number;
  contentType: string;
  body: string;
}

export type SmallFetch = (url: URL, opts: { maxBytes: number; timeoutMs: number }) => Promise<SmallResponse>;

/** GET over https with the guarded lookup, no redirects, a size cap and a hard timeout. */
export const guardedHttpsGet: SmallFetch = (url, { maxBytes, timeoutMs }) =>
  new Promise((resolve, reject) => {
    if (url.protocol !== "https:") return reject(new Error("https only"));
    if (isIP(url.hostname.replace(/^\[|\]$/g, ""))) return reject(new Error("IP literals not allowed"));
    const req = https.request(
      url,
      {
        method: "GET",
        lookup: guardedLookup(),
        headers: { accept: "application/json", "user-agent": "lab-mcp" },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            req.destroy(new Error("response too large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            contentType: String(res.headers["content-type"] ?? ""),
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
        res.on("error", reject);
      },
    );
    const timer = setTimeout(() => req.destroy(new Error("timeout")), timeoutMs);
    req.on("close", () => clearTimeout(timer));
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
