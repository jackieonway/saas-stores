# 门店 HTTP API

业务前缀为 `/stores-api`。门店是平台 `organizationType=STORE` 的组织，平台维护名称、编码、层级、地址和成员；本服务只维护对应门店的营业资料、营业联系人、日报和审计。门店档案的 `id` 是业务技术 ID，`organizationId` 是平台组织 ID，二者不能混用。

## 身份与数据边界

每次业务请求必须携带唯一的 `Authorization: Bearer <stores 应用令牌>`，服务重新校验平台身份、当前应用、资源动作、功能权限，再取当前有效 STORE 组织投影。Cookie 不作为身份。业务正文不能设置租户或 owner。

后端以独立 APP_RESOURCE 服务身份调用平台 `POST /api/apps/stores/authorize`，仅消费 `resource-authorization/1`。USER 的账号、成员和代际取自受验证的 `principal`，不解析公共 `introspection.sub`；内部 app_session 使用固定内部 issuer，外部 access_token 的 issuer 必须准确匹配 `PLATFORM_IDENTITY_ISSUER`。缺失来源、错误受众、错误 tokenUse 或身份绑定均拒绝，不回退旧 introspection。MACHINE 当前不能提供门店所需的 STORE 类型与人员审计证明，返回 `403 SUBJECT_MODE_DENIED`。

外部操作还要求 `PLATFORM_RESOURCE_SCOPE_BINDINGS` 为当前 `resource:action` 登记单个准确 OAuth scope，且回复 scope 集合包含它；缺失或不匹配均拒绝。该 JSON 对象与平台 `platform_resource_bindings`、身份资源登记使用同一审核配置来源，服务不猜测注册名。内部应用能力只使用 `app:access`，仍须通过该操作的功能权限。

所有列表、总数、详情、日报、汇总和写入同时受租户、组织硬边界、资源动作权限及新鲜 STORE 组织集合限制。禁用、到期、非 STORE、无应用授权或范围外组织的历史数据不参与当前结果。历史映射不会自动改类型或删除。

业务记录按租户、组织上限及当前有效 STORE 组织集合约束，不按创建人单独收缩。成员查看、日报使用各自功能权限，不额外要求 `store:read`。

成功响应直接返回记录或分页，没有 `data` 包装。创建返回 `201`，读取及更新返回 `200`。错误为 `{"code":"...","message":"..."}`。响应带 `Cache-Control: no-store`、`X-Request-Id`，不回显上游正文、SQL 或凭据。

系统实体 UUID 统一为 version 7／RFC variant。Path、typed DTO、平台身份投影和筛选参数中的 v4、nil、错误 variant 拒绝，非法筛选不会扩大结果。业务编码、幂等键和安全随机 token 保持各自字符串合同。外部 `X-Request-Id` 仅沿用单个有效 v7，其余情况重新生成 v7 作为系统请求 ID。

## 路由

| 方法与路径 | 资源 / 动作 | 结果 |
| --- | --- | --- |
| `GET /health/live` | 公开 | 进程存活 |
| `GET /health/ready`、`GET /health` | 公开 | 数据库和迁移就绪 |
| `GET /organizations`、`GET /organizations/{organizationId}` | query 指定的七种用途之一 | 平台 STORE 目录 / 单项投影 |
| `GET /stores`、`GET /stores/{id}` | `store/read` | 营业档案分页 / 详情 |
| `POST /stores` | `store/create` | 为已有 STORE 完善营业资料 |
| `PATCH /stores/{id}` | `store/update` | 更新营业字段 |
| `GET /stores/{id}/staff` | `store-staff/read` | 平台当前直接成员分页 |
| `POST /stores/{id}/staff`、`DELETE /stores/{store}/staff/{link}` | 认证并校验 `store-staff/read` | `410 PLATFORM_MEMBERSHIP_MANAGED` |
| `GET /members` | `store/create`、`store/update`、`store-staff/read` | 平台直接成员候选 |
| `GET /stores/{id}/daily-reports`、`GET /daily-reports/{id}` | `store-daily-report/read` | 日报分页 / 详情 |
| `POST /stores/{id}/daily-reports` | `store-daily-report/create` | 新日报 |
| `PATCH /daily-reports/{id}` | `store-daily-report/update` | 更新日报金额 / 备注 |
| `GET /daily-reports/summary` | `store-daily-report/read` | 日期范围内精确汇总 |
| `GET /internal/metrics` | 独立运维 Bearer | 私网 Prometheus 指标 |

本服务不提供组织创建、组织身份修改、成员分配、门店删除或日报删除。旧成员写接口不读取或写入本地关联表，调用方应转到平台组织管理。

## 通用输入

UUID 必须为非 nil、带连字符的标准格式。JSON 写入要求 `Content-Type: application/json`，正文上限 65536 字节，拒绝未知字段。更新必须传 JSON 整数 `version`（1–2147483646）。查询拒绝未知键、重复键、错误百分号编码、NUL 和无效 UTF-8。

分页默认 `page=1&size=20`，page 为 1–1000000，size 为 1–50。普通分页为 `{"records":[],"total":0,"page":1,"size":20}`。业务列表的 count 和 records 来自同一只读事务快照。

CORS 精确匹配必填 `STORES_ALLOWED_ORIGINS`。不支持空配置、`null`、通配符或生产 HTTP。开发额外允许准确回环 HTTP。合法预检返回 204，允许 GET、HEAD、POST、PATCH、DELETE、OPTIONS 及 Authorization、Content-Type、X-Request-Id；不开放 Cookie credentials。没有 Origin 的服务间请求可使用 Bearer。

## 平台 STORE 组织目录

集合请求必须传 `resource`、`action`，可带 `page`、`size`、`q`（去空白前最多 100 字符）。七种用途为 `store/read|create|update`、`store-staff/read`、`store-daily-report/read|create|update`，平台必须配置对应 `organizationLookups` 且类型为 STORE。单项路径只接受 resource/action，不接受分页或搜索。

目录页面除普通分页字段外，包含 `contractVersion:"1.0"`、64 位十六进制 `contextVersion`、UTC RFC3339 `expiresAt`。每个组织投影也包含这三项，以及：

| 字段 | 类型与含义 |
| --- | --- |
| `id`、`tenantId` | UUID 字符串 |
| `parentId` | UUID 字符串或 null |
| `name`、`code`、`path` | 平台当前组织名称、编码和路径字符串 |
| `organizationType`、`status` | 固定 `STORE`、`ENABLED` |
| `revision` | 64 位十六进制修订摘要字符串 |
| `province`、`city`、`district`、`township`、`village`、`address` | 必填字符串，可为空 |
| `contactName`、`contactPhone`、`contactEmail` | 平台组织联系人字段，必填字符串，可为空 |

目录用于选择操作目标，SELF 只列出当前组织。组织投影的短期有效窗口约束服务端本次请求，不要求用户在三秒内填完表。提交只发送选中的 organizationId，服务端重新获取组织与权限，不能提交组织名称等投影字段。

## 营业资料

`GET /stores` 接受 page、size、q、businessStatus、organizationId。q 去除两端空白后最多 200 字符，按字面子串搜索实时平台组织名、编码及本地营业联系信息；百分号和下划线不作为 SQL 通配符。

`POST /stores` 示例：

```json
{"organizationId":"019a174e-0000-7000-8000-000000000001","businessStatus":"OPEN","businessContact":"营业电话或说明","businessHours":"周一至周五 09:00–18:00，周末休息","managerUserId":null}
```

organizationId、businessStatus、businessContact 必填。目标必须是当前允许的有效 STORE。businessStatus 仅 OPEN/CLOSED，businessContact 可为空且最多 200 字符。businessHours 为营业时间说明（最多 200 字符，支持多行、跨日及节假日说明），创建时可省略并默认为空；更新时省略表示保留，空字符串表示清空，null 不合法。managerUserId 可省略、为 null 或当前有效直接成员 UUID；它是营业联系人，不代表平台组织负责人，也不改变业务 owner。

同一 `(tenantId, organizationId)` 只允许一份营业档案，重复返回 `409 STORE_ALREADY_EXISTS`。owner 为资料初始化人，初始 version 为 1。

`PATCH /stores/{id}` 必须含 version，并至少含 businessStatus、businessContact、businessHours、managerUserId 一项。省略 manager 表示保留，null 表示显式清空。不能提交 name、code、address、parentId、organizationId、tenantId、ownerUserId 或 managerDisplayName。

每次保存都会复核最终非空营业联系人，即使只改营业状态或营业时间、未修改联系人。联系人已离职或当前 SELF 范围无法证明子 STORE 联系人时，返回 `404 MEMBER_NOT_FOUND`；用户可显式清空联系人再保存，或切到获授权组织上下文。服务不会自动清空字段，也不会将此情况误判为整个 store:update 撤权。

营业记录返回 id、tenantId、organizationId、ownerUserId、businessStatus、businessContact、businessHours、managerUserId、managerDisplayName、version、createdAt、updatedAt。另有 `organization` 完整实时平台投影，兼容字段 `name` 始终取 `organization.name`。数据库旧 name 仅保留历史，不作为显示和搜索权威源。平台组织联系人与营业联系人是不同字段。

## 平台门店成员

`GET /stores/{id}/staff?page=1&size=20&q=姓名` 返回当前平台直接成员，记录仅有 `id`、`displayName`、`organizationId`。q 在去空白前最多 100 字符。目标 profile 的租户、组织和当前 staff/read 范围必须有效，查看成员不依赖 profile 创建人。

`GET /members` 必须传 resource/action，可带 organizationId（默认当前组织）、page、size、q；仅支持 store/create、store/update、store-staff/read。平台须登记相同 memberLookups。候选数据不能替代提交时的成员复核。历史 store_staff 行保留查询审计价值，当前接口不再从其推断成员关系。

## 日报与汇总

日报列表接受 page、size、dateFrom、dateTo，日期范围含两端。创建正文：

```json
{"businessDate":"2026-10-24","amount":"123.45","note":"当日营业记录"}
```

amount 必填，非负十进制字符串，整数最多 16 位、小数最多 2 位，不接受 JSON 数字、指数、符号或空白。数据库 NUMERIC(18,2)，响应金额固定两位小数，不能通过 JavaScript Number 往返。businessDate 可省略，此时按 Asia/Shanghai 当日取值；前端发送用户确认的明确日期。日期为真实 YYYY-MM-DD，年份 0001–9999。note 默认空，最多 8192 字符。

同店同日唯一，重复为 `409 DAILY_REPORT_EXISTS`。日报 owner 为录入人。更新必须传 version，且至少传 amount 或 note，不允许改门店、营业日或身份。响应保留 id、tenantId、storeId、organizationId、ownerUserId、businessDate、amount、note、version、createdAt、updatedAt。

汇总必须同时传 dateFrom、dateTo，可带 storeId，不接受分页。返回 count、totalAmount、dateFrom、dateTo、storeId；未按店筛选时 storeId 为 null，空金额为 "0.00"。汇总同样排除失效或非 STORE 组织。历史 profile 技术 ID 和报告 storeId 引用不变。

## 失败与恢复

| 状态 / code | 处理 |
| --- | --- |
| `400 VALIDATION_ERROR` | 修正结构、字段、编码、金额、日期或版本 |
| `401 INVALID_APP_TOKEN`、`INVALID_CONTEXT` | 身份失效，清理旧视图并等待平台上下文更新 |
| `403 OPERATION_DENIED`、`DATA_DENIED` | 当前资源动作或数据范围不允许 |
| `403 ORIGIN_DENIED` | 核对准确 origin / 预检配置 |
| `404 RESOURCE_NOT_FOUND` | 业务行或有效 STORE 组织不存在 / 不可见 |
| `404 MEMBER_NOT_FOUND` | 清空无效营业联系人或使用正确组织上下文 |
| `409 VERSION_CONFLICT` | 读取最新版本，由用户明确采用后再提交 |
| `409 STORE_ALREADY_EXISTS`、`DAILY_REPORT_EXISTS` | 查询已存在的组织营业资料或同店同日报 |
| `410 PLATFORM_MEMBERSHIP_MANAGED` | 到平台组织管理维护成员 |
| `413 BODY_TOO_LARGE`、`415 JSON_REQUIRED` | 缩小正文或发送正确 JSON |
| `503 PLATFORM_UNAVAILABLE`、`AUTHORIZATION_UNAVAILABLE` | 平台依赖或配置不可用，请求不放行 |
| `503 DATABASE_UNAVAILABLE` | 检查业务库和 readiness |
| `503 ORGANIZATION_VALIDATION_EXPIRED`、`MEMBER_VALIDATION_EXPIRED` | 请求内的短期校验证据到期，不能继续提交 |
| `503 CREATE_RESULT_UNKNOWN`、`WRITE_RESULT_UNKNOWN` | 先查询原目标和版本，不能自动重发 |

本服务无 Idempotency-Key 重放协议。网络中断、超时、取消、无效成功响应及明确结果未知都不能证明未提交。保留原始 organizationId、profileId、营业日和正文，先核对现有档案 / 日报 / 版本；无读权限时交给有权限人员核对。

组织投影与成员证据使用绝对 `min(PLATFORM_AUTH_TIMEOUT_MS, 3000ms)` 窗口，包含网络、连接池和行锁等待；多个组织取最早到期时间，不能逐页延长。数据库仍按连接池、锁和语句各自的超时预算运行；等待结束后重新核验，过期事务不能继续进入 COMMIT。提交前过期回滚，提交后无法确认返回结果未知。平台与业务库无分布式事务，最后一次复核到 COMMIT 仍有短暂撤销竞态，详见[组织与成员契约](#平台-store-组织与成员契约)。

## 平台 STORE 组织与成员契约

门店是平台组织的一种，`organizationType=STORE`。平台统一维护组织名称、编码、层级、地址、组织联系人、启用状态和直接成员。门店 API 维护营业档案、营业联系人、日报与业务审计，通过 HTTP 消费平台投影，不直接连接平台数据库。

### 数据归属

| 平台权威数据 | 门店业务数据 |
| --- | --- |
| STORE 的组织身份、名称、编码、父组织和路径 | 稳定的 profile 技术 ID，唯一的 tenant/organization 映射 |
| 行政地址、组织联系信息、状态、有效期 | OPEN/CLOSED 营业状态、营业联系说明 |
| 组织成员和成员显示名 | 经当前成员资格复核的营业联系人 |
| 角色、权限和组织硬边界 | 日报、乐观版本、业务 owner 和审计历史 |

managerUserId 表示营业联系人，不是平台组织管理者。门店 owner 为营业档案创建人，日报 owner 为录入人，联系人变化不会改变 owner。profile ID 与日报 storeId 引用由门店业务库维护，组织身份和成员资格以平台当前投影为准。

全新数据库统一执行 `0001_stores.sql`，其中已包含平台受控组织身份约束。`stores_schema_fingerprint()` 与 `_stores_schema_contract` 校验当前完整结构；不再使用历史迁移链或旧版 fingerprint 兼容路径。

### 平台受控组织投影

平台提供私有 `POST /internal/platform/apps/stores/organizations` 与 `/organizations/{organizationId}`。后端使用独立 APP_RESOURCE 服务的 Basic 认证，在 Form body 提交原 token、准确 resource/action、分页和搜索字段；token 不进入 URL。允许的 organizationLookups 为 store/read|create|update、store-staff/read、store-daily-report/read|create|update，均限定 organizationType=STORE。

私有目录外层为 `resource-directory/1`，`directory` 必须准确为 organizations，`expiresAt` 最多三秒；`data` 保留原组织 1.0 DTO。后端同时校验外层与内层截止并取较早值，不因解包、翻页或后续请求延长原证据期限。

平台必须验证当前租户、应用授权、组织和祖先有效状态、功能权限与组织边界；单项不能返回失效、非 STORE 或不可见目标。投影及分页的 contextVersion 必须与业务请求首次取得的授权 contextVersion 相同，revision 为组织修订摘要。响应仅保留[API 字段表](API.md)列出的公开信息。

业务读取按平台分页加载当前允许的 STORE 组织集合，再与租户和组织硬边界共同约束业务查询。平台 404 目标从当前结果排除，授权版本变化或协议异常使请求整体失败。owner 仅作为业务归属和审计字段，不再作为数据权限过滤条件。

公开初始化目录与成员选择执行 require_organization，目标必须在当前组织边界内；组织和成员仍须通过平台当前有效性验证。

### 平台成员用途

| memberLookups | 用途 |
| --- | --- |
| store/create | 为已有 STORE 初始化营业资料时选择营业联系人 |
| store/update | 每次保存非空营业联系人时重新证明当前成员资格 |
| store-staff/read | 只读查看该 STORE 当前有效的直接员工成员 |

浏览器经门店 API 的 `/members` 查询候选；后端以 Basic + Form POST 调用平台 `/internal/platform/apps/stores/members` 与 `/members/{user}`。外层必须为 `resource-directory/1`、directory=members，且截止最多三秒。成员响应仅保留 id、displayName、organizationId，拒绝重复成员、错误组织与异常分页。私有 userId 来自 validated principal 或目录，公共不透明 sub 不能替代它。候选不构成后续写入的永久资格证明。

平台对 actor 和 target 分别验证当前有效的员工身份。客户 context 即使与有效员工共用账号，也不能借用该员工的角色或目录；候选、分页总数和单项目标均只接受指定组织的 ENABLED EMPLOYEE。同账号同组织还有 CUSTOMER 行时，有效员工只返回一次；仅客户账号、已停用员工以及误传的 membership ID 均不能作为营业联系人。既有 id 和 managerUserId 继续表示 user ID，门店 API 不根据浏览器传入的类型判断员工资格。

员工页直接显示平台有效员工成员，不再建立独立成员关系。旧 POST/DELETE staff 路由在员工 actor 授权后返回 410 PLATFORM_MEMBERSHIP_MANAGED，客户 actor 在授权阶段拒绝；两种情况都不写本地历史关系或审计。新 bootstrap、默认权限及策略不包含 assign/unassign。

初始化营业资料和每次更新都通过单项成员接口校验最终非空 managerUserId，包括只改营业状态而保留联系人、显式提交相同联系人。已离职、停用、仅有客户身份的成员或组织边界外联系人返回可纠正的 MEMBER_NOT_FOUND，用户可明确清空后保存，或切换到获授权上下文。不会自动清空联系人，也不会扩大成员目录。

### 时效、连接与事务

授权每次重新取得，成功结果不缓存。组织和单成员校验各使用从 HTTP 发起前开始的绝对短期证据，窗口不超过 min(PLATFORM_AUTH_TIMEOUT_MS, 3000ms)，并受平台 expiresAt、令牌及授权到期约束。加载多个组织时取最早期限，不因后续页面或响应完成而重置。数据库操作仍使用各自的连接池、锁和语句超时预算；每次等待结束后复核证据，到期事务不能继续进入 COMMIT。

组织和成员目录 HTTP 在取得业务连接或行锁前完成。已存在档案更新先完成 scoped 预读并释放连接，再查成员，最后短事务锁定行，重新核对版本、组织、owner、旧联系人。四个资料／日报写入口在审计之后、COMMIT 之前重新在线验证原操作，比较 issuer、凭据用途、原客户端／应用／成员代际、contextVersion、权限和组织边界；撤销或故障使本地业务及审计一起回滚。该来源检查不访问门店业务数据库；不会在持锁期间重新取得组织／成员目录或延长原三秒证据。读取、分页、汇总同样在返回前检查组织及授权时效。

提交前同时检查原授权、原组织／联系人证据及最新在线授权截止；最新回复更早到期时持续使用该较早期限。COMMIT 后也分别检查这些原始与最新期限，已确认写入但证据在提交期间到期时报告结果未知，不能丢弃已知更早的截止或把新回复当作续期。

提交前证据到期时回滚；COMMIT 已确认后又到期，或提交结果无法确认，返回 CREATE_RESULT_UNKNOWN / WRITE_RESULT_UNKNOWN。客户端必须查询原始目标和版本，不自动重发。平台组织 / 成员撤销和业务提交之间无分布式事务，短窗口减少竞态但不承诺跨库原子性。

### 验证范围

验收需覆盖：七个组织用途、三个成员用途、非 STORE 与禁用组织历史排除、contextVersion 降权竞态、短窗口耗尽、组织边界内外的业务行、保留无效联系人拒绝与显式清空成功、锁后版本变化、提交后结果未知。qiankun update 改变身份、组织或授权时，前端取消旧请求并隔离旧页面、候选和表单。

生产授权仅允许 combined canonical 端口，原 intro/context 拆分调用只留在测试原始 HTTP 限额和错误消毒的隔离 fixture 中。当前门店业务拒绝 MACHINE，不能为满足旧 owner／人员审计字段而伪造用户；机器业务开放需要另有 STORE 组织类型证明和独立审计模型。

真实 PostgreSQL 合同还验证有效组织投影在行锁等待中到期：先记录平台实际返回的 expiresAt，通过 pg_stat_activity 与 pg_blocking_pids 证明 API 的 FOR UPDATE 正在等待测试持有的行锁，且此时投影仍有效；到期后释放锁，要求返回 ORGANIZATION_VALIDATION_EXPIRED，营业字段、version、updated_at 和全部审计记录逐值保持不变。该测试复用隔离数据库，不依赖猜测性延迟推断锁竞争。

`tests/postgres_contracts.rs` 的成员专项使用真实门店 PostgreSQL 和受控平台 HTTP fixture。fixture 显式模拟员工／客户及独立状态，用于验证三个目录用途、实际 staff GET、联系人创建／更新、旧 DTO 和无写入失败合同；它不构成平台成员类型权威的数据库验收。真实成员类型、同组织双身份、客户 actor 的祖先角色／超管隔离及目标 SQL 过滤，必须由平台自身的真实 PostgreSQL 测试另行通过。
