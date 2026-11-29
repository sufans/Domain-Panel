import type { DnsRecordInfo, CreateDnsRecordParams, UpdateDnsRecordParams } from "../dnshe";

export type PlatformId = "dnshe" | "cloudflare" | "dnsneko" | "gleam";

export type PlatformCapability =
  | "domains.read"
  | "records.read"
  | "records.create"
  | "records.update"
  | "records.delete"
  | "records.batch"
  | "domains.register"
  | "domains.renew"
  | "zones.manage"
  | "quota.read";

/** 统一记录契约里可以按平台开关的字段。 */
export type PlatformRecordField = "name" | "ttl" | "line" | "priority" | "remark" | "proxied";

export interface PlatformRecordFields {
  /** 创建时可提交的字段；不含 type / content —— 这两个是必填基础字段。 */
  create: PlatformRecordField[];
  /** 修改时可提交的字段。 */
  update: PlatformRecordField[];
  /** 记录类型创建后不可修改（GLEAM 上游明确限制）。 */
  typeLockedOnUpdate?: boolean;
}

/** 批量操作的粒度：子集能力不能被一个布尔值放大成全集。 */
export type PlatformBatchOperation = "delete" | "status" | "ttl" | "line";

export interface PlatformCredentialField {
  key: "api_key" | "api_secret" | "api_token" | "username";
  label: string;
  secret?: boolean;
  required: boolean;
  placeholder?: string;
}

export interface PlatformDefinition {
  id: PlatformId;
  name: string;
  description: string;
  credentialFields: PlatformCredentialField[];
  capabilities: PlatformCapability[];
  /** 上游允许创建/修改的记录类型；缺省表示不限。 */
  recordTypes?: string[];
  /** 各平台真实支持的记录字段，前端据此裁剪表单而不是靠平台名硬编码。 */
  recordFields?: PlatformRecordFields;
  /** 支持的批量操作；缺省或空数组表示不支持任何批量写操作。 */
  batchOperations?: PlatformBatchOperation[];
  upstreamHosts: string[];
  /** 上游公开的限速；未公开时缺省。 */
  rateLimit?: { requests: number; windowSeconds: number };
  /** 限速口径说明：区分「上游文档值」与「本架构的保守预算」。 */
  rateLimitNote?: string;
}

export interface UnifiedDomain {
  id: string;
  name: string;
  platform: PlatformId;
  accountId: number;
  accountAlias: string;
  status: string;
  createdAt: string | null;
  expiresAt: string | null;
  expired: boolean;
  remainingDays: number | null;
  recordCount: number | null;
  raw: unknown;
}

export interface UnifiedRecord {
  id: string;
  domainId: string;
  name: string;
  type: string;
  value: string;
  line: string | null;
  ttl: number;
  priority: number | null;
  /** 上游代理开关（Cloudflare 小黄云 / GLEAM proxied）；不支持时为 null。 */
  proxied: boolean | null;
  /** 上游备注；不支持时为 null。 */
  remark: string | null;
  status: "active" | "paused";
  updatedAt: string | null;
  raw: unknown;
}

export interface PlatformCredentials {
  apiKey?: string;
  apiSecret?: string;
  apiToken?: string;
  username?: string;
}

export interface PlatformAdapter {
  readonly platform: PlatformId;
  verify(credentials: PlatformCredentials): Promise<{ alias?: string | null; identity?: string | null }>;
  listDomains(credentials: PlatformCredentials, accountId: number, accountAlias: string): Promise<UnifiedDomain[]>;
  /**
   * 单域名详情。上游有专用接口时优先使用，避免为了一个域名拉全量分页；
   * 未实现时统一路由会退回 listDomains 过滤。
   */
  getDomain?(credentials: PlatformCredentials, domainId: string, accountId: number, accountAlias: string): Promise<UnifiedDomain | null>;
  listRecords(credentials: PlatformCredentials, domainId: string): Promise<UnifiedRecord[]>;
  /**
   * 单条记录读取。上游有专用接口时优先使用，
   * 避免编辑一条记录就拉全量分页；未实现时统一路由退回 listRecords 查找。
   */
  getRecord?(credentials: PlatformCredentials, domainId: string, recordId: string): Promise<UnifiedRecord | null>;
  createRecord(credentials: PlatformCredentials, domainId: string, input: CreateDnsRecordParams): Promise<UnifiedRecord | null>;
  updateRecord(credentials: PlatformCredentials, domainId: string, recordId: string, input: UpdateDnsRecordParams): Promise<UnifiedRecord | null>;
  deleteRecord(credentials: PlatformCredentials, domainId: string, recordId: string): Promise<void>;
  batchOperation?(credentials: PlatformCredentials, domainId: string, operation: PlatformBatchOperation, ids: string[], value?: string | number | boolean): Promise<void>;
}

export class PlatformError extends Error {
  constructor(
    message: string,
    readonly status = 502,
    readonly code = "platform_error"
  ) {
    super(message);
    this.name = "PlatformError";
  }
}

/**
 * 上游错误正文可能原样回显请求头或凭据，不能直接透传到浏览器。
 * 同时覆盖已知凭据值和常见的 key/value 形式，避免短字符串匹配污染正文。
 */
export function redactPlatformSecrets(message: string, values: Array<string | null | undefined>): string {
  let redacted = String(message || "");
  for (const value of values) {
    const secret = String(value || "").trim();
    if (secret.length >= 4) redacted = redacted.split(secret).join("[REDACTED]");
  }
  return redacted
    .replace(/\b(api[_-]?key|api[_-]?secret|api[_-]?token|authorization|x-api-key|x-api-secret)\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1=[REDACTED]")
    .slice(0, 1000);
}

export function safePlatformMessage(error: unknown, fallback: string): string {
  if (error instanceof PlatformError && error.message.trim()) return redactPlatformSecrets(error.message, []);
  return fallback;
}

export function remainingDays(expiresAt?: string | null): number | null {
  if (!expiresAt) return null;
  const timestamp = new Date(expiresAt.replace(" ", "T")).getTime();
  return Number.isFinite(timestamp) ? Math.ceil((timestamp - Date.now()) / 86400000) : null;
}

export function safePlatformError(error: unknown): PlatformError {
  if (error instanceof PlatformError) return error;
  return new PlatformError(error instanceof Error ? error.message : "平台 API 调用失败");
}
