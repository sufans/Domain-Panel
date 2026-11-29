import type { PlatformAdapter, PlatformDefinition, PlatformId } from "./types";
import { PlatformError } from "./types";

const definitions: Record<PlatformId, PlatformDefinition> = {
  dnshe: {
    id: "dnshe",
    name: "DNSHE",
    description: "DNSHE 子域名、解析记录、注册与续期管理",
    credentialFields: [
      { key: "api_key", label: "API Key", required: true },
      { key: "api_secret", label: "API Secret", required: true, secret: true }
    ],
    capabilities: ["domains.read", "records.read", "records.create", "records.update", "records.delete", "domains.register", "domains.renew", "quota.read"],
    // 上游文档：create 接受这 8 种类型（NS 写入在 disable_ns_management 下会被上游拒绝，
    // 由路由层翻译成 ns_management_disabled 提示），update 为部分更新（至少提供 id 或 record_id）。
    recordTypes: ["A", "AAAA", "CNAME", "TXT", "MX", "NS", "SRV", "CAA"],
    recordFields: {
      create: ["name", "ttl", "line", "priority"],
      update: ["name", "ttl", "line", "priority"]
    },
    upstreamHosts: ["api005.dnshe.com"],
    rateLimit: { requests: 60, windowSeconds: 60 },
    rateLimitNote: "上游文档：默认 60 请求/60 秒；本架构按账号串行聚合，未内置本地令牌桶。"
  },
  cloudflare: {
    id: "cloudflare",
    name: "Cloudflare",
    description: "Cloudflare Zone、DNS 记录和账户资源管理",
    credentialFields: [{ key: "api_token", label: "API Token", required: true, secret: true }],
    capabilities: ["domains.read", "records.read", "records.create", "records.update", "records.delete", "zones.manage", "quota.read"],
    recordFields: {
      create: ["name", "ttl", "priority", "proxied"],
      update: ["name", "ttl", "priority", "proxied"]
    },
    upstreamHosts: ["api.cloudflare.com"],
    rateLimit: { requests: 240, windowSeconds: 60 },
    rateLimitNote: "上游文档：1200 请求/5 分钟（≈240/60 秒）；单账号另有并发与突发限制。"
  },
  dnsneko: {
    id: "dnsneko",
    name: "DNSNEKO",
    description: "DNSNEKO 域名、解析记录和批量 DNS 操作",
    credentialFields: [
      { key: "username", label: "Username", required: true },
      { key: "api_key", label: "API Key", required: true, secret: true }
    ],
    capabilities: ["domains.read", "records.read", "records.create", "records.update", "records.delete", "records.batch"],
    recordFields: {
      create: ["name", "ttl", "line", "priority", "remark"],
      update: ["name", "ttl", "line", "priority", "remark"]
    },
    batchOperations: ["delete", "status", "ttl", "line"],
    upstreamHosts: ["www.dnsneko.com"],
    rateLimit: { requests: 30, windowSeconds: 60 },
    rateLimitNote: "上游文档：账号 30 次/60 秒、IP 60 次/60 秒，滑动窗口，超限返回 429 与 Retry-After。"
  },
  gleam: {
    id: "gleam",
    name: "GLEAM",
    description: "GLEAM 子域名和解析记录管理",
    credentialFields: [{ key: "api_key", label: "API Key", required: true, secret: true, placeholder: "hl6_xxxxxxxxxxxx" }],
    capabilities: ["domains.read", "records.read", "records.create", "records.update", "records.delete"],
    // 上游文档：创建只接受 A / AAAA / CNAME / TXT，TTL 由服务商自动决定，类型创建后不可改。
    recordTypes: ["A", "AAAA", "CNAME", "TXT"],
    // 上游文档：创建/更新只接受 content 与 proxied；主机名固定为已认领的 fqdn，TTL 与类型不可提交。
    recordFields: {
      create: ["proxied"],
      update: ["proxied"],
      typeLockedOnUpdate: true
    },
    upstreamHosts: ["sld.0n.pub"],
    rateLimitNote: "上游文档未公开限速值；本架构按账号串行聚合，遇到 429 直接透传错误。"
  }
};

const adapters = new Map<PlatformId, PlatformAdapter>();

export function listPlatformDefinitions(): PlatformDefinition[] {
  return Object.values(definitions).map((definition) => ({
    ...definition,
    credentialFields: definition.credentialFields.map((field) => ({ ...field })),
    capabilities: [...definition.capabilities],
    ...(definition.recordTypes ? { recordTypes: [...definition.recordTypes] } : {}),
    ...(definition.recordFields
      ? { recordFields: { ...definition.recordFields, create: [...definition.recordFields.create], update: [...definition.recordFields.update] } }
      : {}),
    ...(definition.batchOperations ? { batchOperations: [...definition.batchOperations] } : {}),
    ...(definition.rateLimit ? { rateLimit: { ...definition.rateLimit } } : {}),
    upstreamHosts: [...definition.upstreamHosts]
  }));
}

export function getPlatformDefinition(id: string): PlatformDefinition {
  const definition = definitions[id as PlatformId];
  if (!definition) throw new PlatformError(`不支持的平台：${id}`, 400, "unsupported_platform");
  return definition;
}

export function registerPlatformAdapter(adapter: PlatformAdapter): void {
  if (!definitions[adapter.platform]) throw new PlatformError(`平台未注册：${adapter.platform}`, 500, "platform_not_registered");
  adapters.set(adapter.platform, adapter);
}

export function getPlatformAdapter(id: PlatformId): PlatformAdapter {
  const adapter = adapters.get(id);
  if (!adapter) throw new PlatformError(`平台适配器未加载：${id}`, 500, "adapter_not_loaded");
  return adapter;
}

export function assertPlatformCredentials(id: PlatformId, credentials: Record<string, unknown>): void {
  const definition = getPlatformDefinition(id);
  for (const field of definition.credentialFields.filter((item) => item.required)) {
    const value = credentials[field.key];
    if (typeof value !== "string" || value.trim() === "") {
      throw new PlatformError(`${definition.name} 缺少 ${field.label}`, 400, "invalid_credentials");
    }
  }
}
