# 多平台适配器

平台适配器位于 `src/platforms/`，由 `src/platforms/registry.ts` 注册。新增平台不需要修改 D1 的 `accounts.provider` 字段约束。

## 统一接口

- `GET /api/platforms`：返回平台名称、凭证字段、能力矩阵、限流窗口和上游主机白名单。
- `GET /api/unified/domains`：跨账号实时读取统一域名模型。
- `GET /api/unified/records/:accountId/:domainId`：读取统一解析记录。
- `POST/PUT/DELETE /api/unified/records/...`：记录增删改。
- `POST /api/unified/records/batch`：批量删除、状态、TTL 和线路操作；平台不支持时返回 `unsupported_batch_operation`。

统一模型保留 `platform`、本地 `accountId`、上游对象 `id` 和 `raw` 原始响应，平台特有字段不丢失。
统一记录模型固定包含 `type / name / value / line / ttl / priority / proxied / remark / status`；
平台不支持的字段取 `null`，而不是伪造默认值。

## 已注册平台

| 标识 | 凭证 | 统一能力 | 上游主机 |
| --- | --- | --- | --- |
| `dnshe` | API Key + API Secret | 域名、记录、注册、续期、配额 | `api005.dnshe.com` |
| `cloudflare` | API Token | Zone、记录、配额 | `api.cloudflare.com` |
| `dnsneko` | Username + API Key | 域名、记录、批量记录 | `www.dnsneko.com` |
| `gleam` | API Key | 子域名、记录 | `sld.0n.pub` |

各平台实际写入能力（由 `recordFields` / `batchOperations` 下发，前端据此裁剪表单）：

| 平台 | 创建/修改可提交字段 | 类型可否修改 | 批量操作 |
| --- | --- | --- | --- |
| `dnshe` | 主机、TTL、线路、优先级 | 可改 | 不支持 |
| `cloudflare` | 主机、TTL、优先级、代理 | 可改 | 不支持 |
| `dnsneko` | 主机、TTL、线路、优先级、备注 | 可改 | 删除、状态、TTL、线路 |
| `gleam` | 代理 | 不可改（上游限制） | 不支持 |

`type` 与 `content` 是四个平台共同的基础字段，不参与字段白名单。

## 新增平台步骤

1. 在 `src/platforms/types.ts` 扩展 `PlatformId` 和必要能力。
2. 在 `src/platforms/registry.ts` 增加平台定义、凭证字段、`recordFields`、`batchOperations`、限流和主机白名单。
3. 新增 `src/platforms/adapters/<platform>.ts`，实现 `PlatformAdapter`（含可选的 `getDomain`）。
4. 在 `src/platforms/index.ts` 注册适配器。
5. 为认证头、分页、字段映射、错误和不支持能力添加脱敏夹具测试。

## 更新语义

四个上游的写接口都是整条覆盖（HTTP PUT）。统一更新路由会先读取当前记录并补齐未提交的字段，
再转发给适配器，避免「只改记录值」顺带把代理、TTL、备注重置成上游默认值。

- 请求体里出现平台不支持的字段时返回 `unsupported_record_field`，不静默丢弃。
- `typeLockedOnUpdate` 为真的平台（GLEAM）在类型与当前记录不一致时返回 `unsupported_record_type`，不调用上游。
- 记录不存在时返回 `record_not_found`（404）。

凭证只在服务端从 D1 解密并使用；账号列表、日志和平台元数据接口均不返回明文密钥。

 ## 统一 API 路由

 平台记录操作同时挂载 `/api/unified/records/...` 与 `/api/records/...` 两条路径，前端可按习惯选用。

 - `GET /api/domains/:accountId/:domainId`：返回单个域名的统一模型详情，不与 `/dns`、`/propagation` 等旧路径冲突。
 - `POST /api/accounts/:id/check`：只读连接检测，返回 `{ ok, platform, alias, identity, checked_at }`，不写日志凭据，不返回 Secret。

 详情路由优先调用适配器的可选 `getDomain`（DNSHE `subdomains/get`、Cloudflare `GET /zones/{id}`、
 DNSNEKO `GET /domains/{id}`、GLEAM `GET /subdomains/{id}`）；未实现的适配器退回 `listDomains` 过滤。

 ## 平台定义字段

 除能力矩阵外，平台定义还支持：

 - `recordTypes?: string[]`：上游允许的记录类型白名单。缺省表示不限。例如 GLEAM 只允许 `A / AAAA / CNAME / TXT`，前端据此裁剪下拉列表。
- `recordFields?: { create: string[]; update: string[]; typeLockedOnUpdate?: boolean }`：各平台真实接受的记录字段；服务端按它拒绝不支持的字段，前端按它裁剪表单。
- `batchOperations?: ("delete" | "status" | "ttl" | "line")[]`：批量操作的粒度。缺省或空数组表示不支持任何批量写操作，即使 `records.batch` 能力被声明。
- `rateLimit?` / `rateLimitNote?`：上游公开限速与口径说明。未公开限速的平台（GLEAM）省略 `rateLimit`，只保留说明，不编造数值。

 限速目前是元数据，用于展示与前端提示；本架构没有在 Worker 内做本地令牌桶。

 ## 错误码

 | 错误码 | 含义 |
 | --- | --- |
 | `unsupported_operation` | 该平台不支持此操作（能力矩阵检查） |
| `unsupported_batch_operation` | 该平台不支持这一种批量操作（`batchOperations` 未包含） |
 | `unsupported_record_type` | 提交的记录类型不在 `recordTypes` 白名单内，未到达上游 |
| `unsupported_record_field` | 提交了该平台不接受的记录字段，未到达上游 |
| `record_not_found` | 更新目标记录不存在或不属于该域名 |
| `domain_not_found` | 域名不存在或不属于该账号 |
 | `unsupported_platform` | 平台 ID 未注册 |

 ## 安全边界

 - 凭证只在服务端解密使用。`GET /api/accounts` 对 DNSNEKO / GLEAM 旧布局输出 `dnsneko:legacy:<sha256 前 12 字节>` 指纹，不泄露明文密钥。
 - 前端通过 `POST /api/accounts/:id/check` 验证凭据有效性，不接触原始 Secret。
 - 新增平台只需扩展 `PlatformId`、注册定义、实现 `PlatformAdapter`、添加测试夹具，不修改数据库 `CHECK` 约束或聚合路由。
