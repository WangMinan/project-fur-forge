# 媒体公开与保护策略

> **角色**：当前媒体公开行为的唯一事实源。
> **最后校准**：2026-12-20，更新 OSS 浏览器直传来源和网页衍生桶 CORS。
> **状态分层**：媒体配方、阶段 D 页面、第 7 节 Endpoint 分离、T52-E2 私有/BPA preflight、T52-E3 ESA 公开投影和 T52-E4 精确缓存撤销均已完成工程实现。阶段 F 不再改变媒体产品契约，主要填写真实值、执行云配置和运行冻结 preflight；所需独立运维辅助脚本按 TASKS 的 F 边界处理。未在目标环境执行的 live 检查不得描述为生产通过。

## 1. 核心原则

是否打水印由公开展示位置与媒体用途决定，不由横竖方向决定。

- 首页 Hero、委托 Hero 和首页业务入口无水印；
- 标准作品、常规领养和展会掉落使用活动品牌水印；
- `/returns` 与设定返图页使用无水印返图派生；
- 永久原图、处理源、Logo 候选、管理预览和返图授权记录始终私有；
- 所有公开图片预生成、验证、去除不需要的 EXIF，并使用不可变身份；
- 公开页面不得用 `x-oss-process` 临时加工，也不得用 CSS 叠 Logo 冒充发布结果；管理端允许服务端固定尺寸的 OSS 私有缩略图，由认证同源接口返回字节，处理参数不得由客户端自由指定；
- 正式环境中“可被网页访问”不等于 OSS 匿名可读：两只 Bucket 都私有，访客通过 ESA HTTPS URL 访问网页衍生物；
- 下架分成两个诚实状态：页面投影立即撤销；ESA 服务器侧缓存通过精确 purge 撤销，完成时限必须在目标环境实测后记录。

## 2. 展示位置矩阵

| 展示位置 | 媒体来源 | 保护方式 | 用途/配方 |
| --- | --- | --- | --- |
| 首页 Hero 横/竖图 | 首页资产 | 无水印 | `site-display-v2`（升级期间整体回退 `site-display-v1`） |
| 委托 Hero 横/竖图 | 委托资产 | 无水印 | `site-display-v2`（升级期间整体回退 `site-display-v1`） |
| 首页委托/领养入口 | 独立入口源 | 无水印 | `home-entry-commission` / `home-entry-adoption` |
| 首页精选、作品列表/详情 | 作品主图/出厂照 | 活动水印 | `recipe-v3` + 活动 profile |
| 常规领养与展会掉落 | 设定图/出厂照 | 活动水印 | 与作品相同 |
| `/returns` 与 `/returns/{slug}` | `return_photo` | 无水印 | `return-wall` / `return-display-v1` |
| 管理端原图/Logo/处理源 | 私有对象 | 登录后同源 GET | 卡片 `w=320`、出厂照 `w=640`、Hero 编辑/作品设定图/领养封面/委托详情 `w=1280`、显式原图内联预览、`no-store` |

返图不使用“轻量水印”，也不随活动作品 profile 切换。

## 3. 已落地媒体身份

### 3.1 站点展示

`site-display-v2` 身份至少包含输入资产/摘要、公开用途、输出宽高/格式/质量、裁剪或焦点、配方版本和 `protection_mode=none`。不携带水印 Logo/profile/几何参数。

- 首页横版 Hero 在 768/1280/1920 基础上增加 2880×1620 与 3840×2160；
- Hero WebP 质量固定为 90，站点入口仍保持既有较轻质量；
- `srcset` 继续按视口和 DPR 选择，普通屏幕不强制下载 2880/3840；
- 公开投影优先完整 `site-display-v2`，升级未完成时只整体回退完整 `site-display-v1`，不能跨版本拼 SourceSet；
- v2 使用新路径和新身份，不覆盖或改写既有 v1 对象。

### 3.2 作品保护

作品、常规领养和展会掉落使用：

```text
recipe_version = recipe-v3
protection_mode = watermark
watermark_profile = active brand-centered-v2
```

profile 或配方像素改变都生成新 Key，在完整校验后原子切换。仍被引用的旧版本不能删除；新配方未完整生成前只允许整体回退完整 `recipe-v2` / `recipe-v1` SourceSet，不能跨配方拼接。

`recipe-v3` 保持版式语义，只修正作品竖图在高分辨率档位中水印显得过小的问题：

- 竖版 `studio_photo` 的 `detail` 与所有 3:4 `work-card` 仍为单个 `center` 水印；
- 两种竖图用途统一以 480 px 为水印参考宽度，随 480/768/1200 或 960/1600/2400 输出档位等比放大；详情图、3:4 卡片与后台公开水印预览因此保持相同的相对尺寸；
- 横版原比例 `detail` 保持原有单居中尺寸；
- `design-sheet` 继续为左右两个不重叠水印，并按现有 960 px 参考宽度缩放；不得把双水印套到竖图。

活动 profile 的管理流程不要求先生成品牌页真实预览。品牌页一次提交 Logo、参数和 branding 版本，服务端创建或复用不可变 profile 并启动同一个持久重建 operation：空库或无目标作品时可直接激活；已有公开作品时，先生成和校验完整新变体，再原子切换活动 profile。切换前失败继续使用旧 profile，首次失败保持无活动 profile；切换后的旧对象清理失败不回退新 profile，只重试清理。历史预览 API/operation 可以保留兼容，但新 UI 不调用。

设定图和出厂照的后台公开水印预览仍复用活动 profile 与实际 `buildWatermarkProcess`，仅作为作品编辑器中的可选视觉检查，不是作品发布或 profile 切换门禁。profile 一旦启用，后续作品上传、预览和发布自动使用当前活动 profile。

低分辨率 `design_sheet` 不直接成为公开配方输入。作品发布时先按实际用途计算所需最小几何尺寸，使用内嵌 FFmpeg Lanczos 保持原比例放大并生成 `design-sheet-upscale-lanczos-v1` 私有 `preprocess` 变体；不裁掉主体、不覆盖永久原图，也不宣称恢复细节。后续 `recipe-v3` 只从验证为 READY 且不超过 OSS 处理输入上限的该处理源生成公开图。

低分辨率 `studio_photo` 采用同一发布链，但使用独立 `studio-photo-upscale-lanczos-v1` 身份。发布检查不以像素不足阻断；同一 publication operation 在 `PREPARING_SOURCE` 阶段按当前用途计算最小几何尺寸，主图同时覆盖 2400 px `detail` 与 1200 × 1600 `work-card`，非主图覆盖 `detail`。FFmpeg Lanczos 保持原比例生成 READY 私有 `preprocess` 变体，永久原图不覆盖；卡片焦点/裁切按处理源实际尺寸执行，后续 `recipe-v3` 只消费验证完成的处理源。适配失败保持作品未发布并保留原图，可重新发布重试。

普通大文件压缩 `preprocess` 继续遵守最长边 4096 px；作品低分辨率适配是受控例外。仅当 `media_role` 与 `studio-photo-upscale-lanczos-v1` 或 `design-sheet-upscale-lanczos-v1` 精确匹配时，保持原比例并满足公开用途所需最小尺寸的 READY 私有处理源可以超过 4096 px，但仍受通用 12000 px 边长、20MB OSS 处理输入上限、不可变身份和原图保留约束。公开变体只能引用验证完成的同资产、同角色处理源，不得借配方名放宽其它 preprocess。

### 3.3 返图

```text
media_role = return_photo
usage = return-wall
recipe_version = return-display-v1
protection_mode = none
watermark_profile_id = NULL
```

返图保持原始比例，使用 `resize,m_lfit`，按源宽收敛 480/768/1080 阶梯，提供 WebP 与 JPEG/PNG fallback；纠正方向后重编码并移除不需要的 EXIF；不公开 GPS、设备、原文件名或授权信息。

## 4. 不可变身份与公开投影

- 公开像素变化必须生成新对象，不能覆盖已发布 Key；
- 同一完整公开身份最多一条 READY 记录；
- READY 记录必须有 MIME、尺寸、摘要和正字节数；
- SourceSet 只从匹配用途、配方、保护模式和活动 profile 的 READY 记录组装；
- 数据库保存对象身份/相对路径，公开响应统一用 `MEDIA_BASE_URL` 组装稳定的 ESA HTTPS URL；
- 首页、作品、领养、返图和 Hero 复用同一 URL 组装规则，不各自复制逻辑；
- 公开 DTO 可以包含 ESA 媒体 URL；禁止的是私有 OSS Key、私有 OSS 签名 URL、原始 OSS Bucket 地址和 Secret；
- 首版不实现自定义边缘 URL 鉴权，后续若需要必须作为独立迭代重新设计和验收。

管理端私有预览不属于公开投影：列表/卡片只请求 `w=320`，出厂照请求 `w=640`，Hero 大图编辑、作品设定图、领养封面与委托详情请求 `w=1280`。读取永久原图由管理员明确点击并发送 `original=1`；历史无参数委托原图链接保持兼容。所有响应继续 `no-store`，缩略处理失败不得回退并传输完整原图。

2026-09-09 用户追加授权回滚 PR #31 的浏览器 OSS 直读方案：既有图片接口恢复同源图片字节响应，
服务端通过 OSS SDK 读取永久原图或固定尺寸缩略结果，不返回 `delivery=url` 签名 DTO 或 302。
永久原图返回可信图片 MIME 与 `Content-Disposition: inline`，保留新窗口浏览器原生预览。
Hero 临时裁切预览继续检查自身到期时间与资产 READY 状态；邮件附件与工作单继续读取原始字节。
管理图片 GET 响应不包含私有对象路径或 OSS GET 签名；它们不进入公开 DTO、公开 HTML、日志或浏览器持久化存储。
图片请求与被动会话检查不更新活跃时间或续 Cookie；八小时闲置会话失效后必须重新登录，无周期性保活。
本次不新增 ESA 私有缓存或边缘函数，不改变两桶私有属性及公开派生分发。

## 5. 首页入口与配方隔离

首页两个入口使用独立用途：

- `home-entry-commission`；
- `home-entry-adoption`。

即使和 Hero/作品使用同一源资产，也要生成独立身份，以保证入口比例、无水印和精确清理。缺少完整 READY 入口图时使用受控无图状态，不回退到私有原图或任意作品。

展会掉落可作为当前领养数据来源，但自身卡片/详情仍使用作品水印；入口媒体仍是独立无水印用途。

## 6. 两只 Bucket 的生产职责（阶段 E 实现，阶段 F 执行）

### 6.1 私有原图 Bucket

保存：

- 永久作品/返图原图；
- FFmpeg 预处理、低分辨率 Hero、设定图和出厂照适配源；
- 水印 Logo 候选；
- 管理预览和临时处理对象。

要求：private + Bucket 级 Block Public Access；匿名 GET 403；不配置任何公开媒体 origin；私有 Key 不进入公开 DTO/HTML/日志；永久原图不受生命周期误删。

### 6.2 网页衍生 Bucket

应用新写入的生产对象只允许是经过完整身份生成和验证的网页衍生物。正式要求同样是 private + Bucket 级 Block Public Access，原始 OSS 域名匿名 GET 403。

既有 `dev/web/**` 等本地测试衍生对象可以暂时保留。生产预检不把“对象未登记在当前生产数据库”作为失败，也不清理这些旧对象；它们不能进入生产公开 DTO，不能借此把永久原图、处理源或管理预览写入衍生 Bucket。

禁止保存永久原图、处理源、Logo 源、管理预览、授权附件或其他私有数据。

ESA 同账号私有 OSS 回源可读取该 Bucket 全部对象，ESA 侧不能把“错误混入同一 Bucket 的私有对象”自动变安全。因此“这里只能放可作为网页媒体发布的衍生物”是生产安全门禁，而非命名建议。

### OSS CORS

2026-12-20 起，原图桶只允许以下浏览器来源执行条件 PUT。协议、主机和端口都要匹配。

| 用途 | 正式站 | 本地开发 |
| --- | --- | --- |
| 官网委托投递 | `https://ditedog.com` | `http://127.0.0.1:3000` |
| 后台图片上传 | `https://admin.ditedog.com` | `http://localhost:3000` |

条件 PUT 的 OSS V4 附加签名头包含 `content-length`，值等于会话申请的精确字节数。浏览器自动生成该头，前端不得手动添加。CORS 预检的自定义请求头只允许 `Content-Type`、`Content-MD5`、`x-oss-forbid-overwrite`、`x-oss-meta-sha256` 四个请求头。预检缓存时间为 0 秒。直传不携带登录 Cookie，仍需有效的条件签名。应用 API 继续校验来源、会话或上传令牌。

网页衍生桶无直连 CORS 规则。公开图片由 ESA 同账号私有回源，后台预览由认证同源接口返回字节。两桶保持 private 和阻止公共访问。详见[变更与验证](../../需求3-站点业务简化与委托投递/implementation/notes/2026-12-20-OSS-CORS.md)。

### 6.3 现有 Bucket 直接切换

- 继续使用现有两只杭州 Bucket；
- 不新增生产/开发 Bucket；
- 不保留旧 public-read 地址、双读、代理或兼容重定向；
- 直接把两只 Bucket ACL 改 private，并开启 Bucket 级 BPA；
- 审计历史 Object ACL 与 Bucket Policy，不能只改 Bucket ACL；
- ACL 切换导致旧开发站直接 OSS 图片失效是已接受结果；
- 回滚不得恢复 public-read。

## 7. Endpoint 与上传边界（T52-E1）

| 场景 | 地址 |
| --- | --- |
| 杭州 ECS 服务端 OSS SDK | `https://oss-cn-hangzhou-internal.aliyuncs.com` |
| 本地服务端 OSS SDK | `https://oss-cn-hangzhou.aliyuncs.com` |
| 管理浏览器条件 PUT | 私有 Bucket 杭州公网域名 |
| 管理浏览器私有图片 GET | 管理 Host 同源接口，app 经 OSS SDK 读取并返回字节 |
| 公开网页媒体 | `https://public-media.ditedog.com`（ESA） |

- `OSS_ENDPOINT` 只供服务端 SDK；
- `OSS_UPLOAD_BASE_URL` 必须真正控制浏览器签名 URL Host，不能只存在于配置 Schema；
- `MEDIA_BASE_URL` 在生产固定为 `https://public-media.ditedog.com`，拒绝原始 OSS 域名；
- 生产签名 URL 绝不能包含 `-internal`；
- `.env` 生产实例、两个示例、runtime 示例/校验、部署说明和 preflight 同步；
- 当前应用 AK/SK 保持，仍只进入服务端 Secret。

当前实现分离服务端与浏览器 OSS SDK client：服务端读写使用 `OSS_ENDPOINT`，条件 PUT 和短效 GET 签名使用 `OSS_UPLOAD_BASE_URL`。ESA purge 使用 `ESA_SITE_ID`、`ESA_API_ENDPOINT`，并与 OSS SDK 共用 `.env` 中现有的 `OSS_ACCESS_KEY_ID` / `OSS_ACCESS_KEY_SECRET`；不再维护重复的 ESA AccessKey 变量。公开路径是否必须是 `prod/web/**` 由 `APP_ENV=production` 判定，不再通过媒体域名猜测运行环境。

## 8. ESA 访问与缓存（T52-E3/E4）

### 8.1 同账号私有 OSS 回源

- `public-media.ditedog.com` 只回源网页衍生 Bucket；
- ESA 首次开启同账号私有 OSS 回源后，由阿里云使用 STS 临时令牌并在回源请求中添加 `Authorization`；业务应用不申请、不保存、不轮换 STS；
- 首版不部署自定义边缘函数或 URL 鉴权。公开媒体 URL 可直接访问，真正的私有边界是原始 OSS 匿名拒绝、严格分桶和只发布验证完成的衍生物；
- 生产公开投影只接受 `https://public-media.ditedog.com/prod/web/**`；原图、处理源、管理预览、其他环境前缀和原始 OSS URL 均 fail closed；
- 该访问边界不承诺清除终端已经下载或截图的副本。

### 8.2 查询参数

- 公开媒体 URL 不带业务鉴权参数；
- ESA 缓存规则忽略无业务意义的查询参数；
- `x-oss-process`、随机 nonce 和任意查询串既不能生成新像素，也不能制造不同源站请求。

### 8.3 缓存

- 不可变 Key 允许 ESA 节点长缓存；
- 浏览器缓存时间按不可变对象与下架需求配置，不与签名 TTL 绑定；
- ESA 出站响应头与节点缓存分别配置，不能误以为改浏览器头会改变节点缓存；
- 404 初始短缓存 60 秒，观察后调整；
- 媒体域名不得在源站 404/故障时继续提供已下架旧图片。

### 8.4 WAF、源站保护与用量

- ESA WAF/速率限制负责首版滥用控制；原始 OSS 私有、分桶和发布投影仍是媒体安全主边界；
- 正式套餐启用源站保护后，ECS 80 只允许 ESA 回源 IP，3000 始终只绑定 loopback；
- Free 套餐只用于开发/验证，不作为正式生产 SLA；套餐配额、预算和任何用量保护不能替代鉴权，并必须在 T53 当日控制台与目标环境实测后填写。

## 9. 发布、下架与恢复

### 9.1 发布

作品、返图、Hero 与站点入口继续：

1. 固化请求版本；
2. 生成缺失变体；
3. 验证衍生对象；
4. 原子切换业务状态/公开投影；
5. 写审计记录；
6. 失败只清理当前 attempt 新对象，旧公开版本持续可用。

正式环境的“验证可公开”改为：应用有权限读取/HEAD、对象身份完整、ESA 媒体 URL 能 200；不再要求原始 OSS 匿名 GET 200。

### 9.2 下架

1. SQLite 事务先撤销页面公开投影；
2. 固化精确 OSS Object Key 与 ESA File URL manifest；
3. 删除不再引用的衍生对象；
4. 在当前 app 进程内后台提交 `PurgeCaches(Type=file)`，不等待提交响应或轮询完成；
5. OSS 清理完成即收敛 operation，返回下架成功；ESA 提交响应仅更新缓存任务字段，不改变业务终态；
6. OSS 清理失败保留精确 manifest 与重试入口；ESA 提交失败仅记录稳定 reason，不阻塞业务；已有 ESA `TaskId` 保留且不重复提交；
7. 重启恢复继续未完成的 OSS 清理，不重复改变已提交业务状态。后台 ESA 提交为 best-effort，进程退出可能中断；已完成业务不因缓存任务重启恢复。

2026-09-09 用户明确授权作品下架与共享 Hero 停用不等待 ESA。第 1 步完成后页面立即下架，响应仅等待必要的 OSS 清理；UI 显示“已下架，缓存撤销在后台处理”，不将 ESA 迟缓或失败显示为下架失败，也不将任务已提交宣称为缓存已撤销。ESA TaskId、URL manifest 和提交失败原因仍单独保留用于诊断。

### 9.3 删除

- 清理只用精确 manifest，不列举前缀批量删除；
- 仍被其他投影/旧有效版本引用的对象不得删除；
- 删除返图设定先下架其已发布返图并完成媒体撤销，再删除记录；私有永久原图保留；
- 不建设通用回收站或统一 `deleted_at`。

## 10. 验收标准

### 已落地配方保持

- 首页/委托/入口无水印；
- 作品/领养/展会掉落使用活动水印；
- 返图 `return-display-v1` 无水印、原比例、EXIF 收敛；
- profile 切换不改变站点与返图身份；
- 横/竖/方图三视口无坏图、异常裁切或溢出。
- 作品竖版 `detail` 与 3:4 `work-card` 在所有响应式宽度保持单个居中水印，并统一按 480 px 参考宽度保持相同相对尺寸；后台公开水印预览与详情一致，设定图仍为左右双水印。
- 管理端触发的大文件预处理、Hero/设定图/出厂照适配和处理重试均显示 FFmpeg 动态等待进度、阶段与已等待时间；不伪造静态图连续百分比，也不阻塞状态轮询。

### 阶段 E 媒体开发门禁

- 稳定 ESA URL、公开 DTO/SSR、下架 purge、恢复和日志脱敏全部实现；
- preflight、环境 Schema、production verify、Compose/ops 与 Handbook 命令完整；
- ESA 媒体访问、原始 OSS 拒绝、Endpoint、缓存参数、失败/重启在受控环境通过；
- T49/T50 在同一 SHA 复核后才能签署 GATE-E。

### 阶段 F 目标环境门禁

- 两只原始 OSS Bucket 域名匿名 GET 均为 403；
- 已发布 ESA 媒体 URL 200，未发布/已撤销对象不可读；
- 公开 HTML/DTO 只有 ESA URL，不含 OSS 域名或私有 Key；
- 浏览器上传 URL 为公网私有 Bucket 域名，ECS 服务端使用杭州内网 Endpoint；
- 网页衍生 Bucket 内容抽样与数据库公开身份一致，私有原图不出现在该 Bucket；
- 随机 query 与 `x-oss-process` 不产生新缓存/回源像素；
- warm 后下架：页面立即隐藏，精确 ESA purge 完成后旧 URL 不再由边缘返回，并记录实际用时；
- ESA purge 失败/进程中断/重复重启保持唯一业务终态并可恢复；
- 日志、错误、审计和 artifact 不含 AK/SK、原始 OSS 签名 URL 或私有 Object Key；
- Handbook 的权限、CORS、缓存、封顶、预算、监控与回滚证据齐全。

## 11. 文档去重

本文是媒体公开与保护唯一事实源。当前 ESA 依据见 [`../planning/ESA-PRODUCTION-DECISION-2026-08-09.md`](../planning/ESA-PRODUCTION-DECISION-2026-08-09.md)，阶段 F 人工步骤见 [`../implementation/PRODUCTION-LAUNCH-HANDBOOK.md`](../implementation/PRODUCTION-LAUNCH-HANDBOOK.md)。历史 T10/T14–T36 notes 对当时 public-read 行为有效，但不能覆盖本策略的阶段 E 实现/阶段 F 执行契约。
