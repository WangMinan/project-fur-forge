# 需求导航

本目录保存需求契约、实施记录与证据。先定位任务所属需求，再读取 STATE、SPEC、TASKS；不要把最新需求当成对全部历史契约的替换。

## 需求目录

状态摘要只用于导航，实时事实和执行勾选分别以各目录的 STATE、TASKS 为准。

| 需求 | 导航状态 | 状态 / 规格 / 任务 |
| --- | --- | --- |
| 需求1 · 兽装工作室主页 | 已关闭；Host、媒体、部署与恢复历史基线 | [STATE](需求1-兽装工作室主页/STATE.md) · [SPEC](需求1-兽装工作室主页/requirements/SPEC.md) · [TASKS](需求1-兽装工作室主页/implementation/TASKS.md) |
| 需求2 · 站点导航与内容增强 | 已关闭；部分能力被后续需求覆盖 | [STATE](需求2-站点导航与内容增强/STATE.md) · [SPEC](需求2-站点导航与内容增强/requirements/SPEC.md) · [TASKS](需求2-站点导航与内容增强/implementation/TASKS.md) |
| 需求3 · 站点业务简化与委托投递 | 已关闭；业务与退役基线 | [STATE](需求3-站点业务简化与委托投递/STATE.md) · [SPEC](需求3-站点业务简化与委托投递/requirements/SPEC.md) · [TASKS](需求3-站点业务简化与委托投递/implementation/TASKS.md) |
| 需求4 · 站点视觉升级与内容合规 | 仅阶段 E 开放；其范围不限制另行授权的新需求 | [STATE](需求4-站点视觉升级与内容合规/STATE.md) · [SPEC](需求4-站点视觉升级与内容合规/requirements/SPEC.md) · [TASKS](需求4-站点视觉升级与内容合规/implementation/TASKS.md) |
| 需求5 · 委托邮件通知与站点配置 | 本地实现记录已形成；发布、部署见该需求记录 | [STATE](需求5-委托邮件通知与站点配置/STATE.md) · [SPEC](需求5-委托邮件通知与站点配置/requirements/SPEC.md) · [TASKS](需求5-委托邮件通知与站点配置/implementation/TASKS.md) |
| 需求6 · 作品图片构图与详情展示 | 本地实现与验证完成；待用户人工验收 | [STATE](需求6-作品图片构图与详情展示/STATE.md) · [SPEC](需求6-作品图片构图与详情展示/requirements/SPEC.md) · [TASKS](需求6-作品图片构图与详情展示/implementation/TASKS.md) |
| 需求7 · 公开站中英切换 | 本地实现与自动验证完成；待独立 Review/人工验收 | [STATE](需求7-公开站中英切换/STATE.md) · [SPEC](需求7-公开站中英切换/requirements/SPEC.md) · [TASKS](需求7-公开站中英切换/implementation/TASKS.md) |
| 需求8 · ESA故障维护页 | 已覆盖 ESA 连接故障与 Nginx 后端不可用；业务错误透传 | [STATE](需求8-ESA故障维护页/STATE.md) · [SPEC](需求8-ESA故障维护页/requirements/SPEC.md) · [TASKS](需求8-ESA故障维护页/implementation/TASKS.md) |
| 需求9 · 管理列表风格统一 | 列表、搜索与下拉统一；用户已确认完成 | [STATE](需求9-管理列表风格统一/STATE.md) · [SPEC](需求9-管理列表风格统一/requirements/SPEC.md) · [TASKS](需求9-管理列表风格统一/implementation/TASKS.md) |
| 需求10 · 大图管理工作区 | 大图工作区与后台页头统一；用户已确认 | [STATE](需求10-大图管理工作区/STATE.md) · [SPEC](需求10-大图管理工作区/requirements/SPEC.md) · [TASKS](需求10-大图管理工作区/implementation/TASKS.md) |
| 需求11 · main代码审查与精简整改 | 12项本地整改完成；验证边界及待人工验收见 STATE | [STATE](需求11-main代码审查与精简整改/STATE.md) · [SPEC](需求11-main代码审查与精简整改/requirements/SPEC.md) · [TASKS](需求11-main代码审查与精简整改/implementation/TASKS.md) |
| 需求12 · 作品目录排除纯设定图领养 | 局部覆盖需求4/6目录兜底；领养与详情不变 | [STATE](需求12-作品目录排除纯设定图领养/STATE.md) · [SPEC](需求12-作品目录排除纯设定图领养/requirements/SPEC.md) · [TASKS](需求12-作品目录排除纯设定图领养/implementation/TASKS.md) |
| 需求13 · 领养价格与画师展示 | 本地实现与验证完成；待用户验收 | [STATE](需求13-领养价格与画师展示/STATE.md) · [SPEC](需求13-领养价格与画师展示/requirements/SPEC.md) · [TASKS](需求13-领养价格与画师展示/implementation/TASKS.md) |
| 需求14 · 在线文本维护 | 用户已验收；授权PR合并与出包 | [STATE](需求14-在线文本维护/STATE.md) · [SPEC](需求14-在线文本维护/requirements/SPEC.md) · [TASKS](需求14-在线文本维护/implementation/TASKS.md) |
| 需求15 · 确认弹窗与快速检查 | 用户已验收；授权PR合并与出包 | [STATE](需求15-确认弹窗与快速检查/STATE.md) · [SPEC](需求15-确认弹窗与快速检查/requirements/SPEC.md) · [TASKS](需求15-确认弹窗与快速检查/implementation/TASKS.md) |
| 需求16 · 公开仓库清理与源码许可 | 主分支清理与新克隆复验已完成，平台副本另计 | [STATE](需求16-公开仓库清理与源码许可/STATE.md) · [SPEC](需求16-公开仓库清理与源码许可/requirements/SPEC.md) · [TASKS](需求16-公开仓库清理与源码许可/implementation/TASKS.md) |
| 需求17 · 后台录入已有委托 | 本地实现与自动验证完成；已提供本地预览 | [STATE](需求17-后台录入已有委托/STATE.md) · [SPEC](需求17-后台录入已有委托/requirements/SPEC.md) · [TASKS](需求17-后台录入已有委托/implementation/TASKS.md) |
| 需求18 · 大图手动构图 | 用户已验收 | [STATE](需求18-大图手动构图/STATE.md) · [SPEC](需求18-大图手动构图/requirements/SPEC.md) · [TASKS](需求18-大图手动构图/implementation/TASKS.md) |
| 需求19 · 已领养作品发布 | 用户已验收 | [STATE](需求19-已领养作品发布/STATE.md) · [SPEC](需求19-已领养作品发布/requirements/SPEC.md) · [TASKS](需求19-已领养作品发布/implementation/TASKS.md) |
| 需求20 · 官网委托手机号选填与 QQ 查重 | 本地实现，待发布 | [STATE](需求20-官网委托手机号选填/STATE.md) · [SPEC](需求20-官网委托手机号选填/requirements/SPEC.md) · [TASKS](需求20-官网委托手机号选填/implementation/TASKS.md) |
| 需求21 · 委托资料加密 | 本地实现，待发布 | [STATE](需求21-委托资料加密/STATE.md) · [SPEC](需求21-委托资料加密/requirements/SPEC.md) · [TASKS](需求21-委托资料加密/implementation/TASKS.md) |
| 需求22 · 兽装类型与委托资料编辑 | 用户已验收 | [STATE](需求22-兽装类型与委托资料编辑/STATE.md) · [SPEC](需求22-兽装类型与委托资料编辑/requirements/SPEC.md) · [TASKS](需求22-兽装类型与委托资料编辑/implementation/TASKS.md) |

## 按主题补读

| 主题 | 文档与覆盖关系 |
| --- | --- |
| 业务与退役 | [需求3 foundation](需求3-站点业务简化与委托投递/foundation/README.md)；关闭不等于允许恢复退役能力 |
| 公开文案、模型与视觉 | 需求4 [COPY](需求4-站点视觉升级与内容合规/requirements/COPY.md)、[models](需求4-站点视觉升级与内容合规/models/README.md)、[design](需求4-站点视觉升级与内容合规/.design/README.md)；后续需求按明确条款覆盖 |
| 媒体与预览 | [媒体策略](需求1-兽装工作室主页/requirements/MEDIA-PUBLICATION-POLICY.md) 包含历史水印、返图与旧配方描述；当前退役结果以需求3 foundation、需求4 SPEC 的退役条款及 [T47-F4](需求4-站点视觉升级与内容合规/implementation/notes/2026-08-29-T47-F4-MOBILE-PDF-MEDIA-RETIREMENT.md) 为准。当前管理同源预览见 [需求5交接](需求5-委托邮件通知与站点配置/implementation/notes/2026-09-09-ADMIN-IMAGE-PROXY.md) 与部署文档 |
| 内部邮件与站点配置 | 需求5 SPEC 的内部 SMTP 授权覆盖早期“禁用 SMTP”条款，不扩展为对外自动邮件 |
| 委托资料加密 | [需求21](需求21-委托资料加密/requirements/SPEC.md) 覆盖需求17、20的明文存储及查重索引实现，业务规则不变。首次跨越 0066 见[升级手册](../docs/DEPLOYMENT.md#commission-pii-upgrade)。 |
| 后台补录委托 | 需求17 [SPEC](需求17-后台录入已有委托/requirements/SPEC.md) 定义少量手工录入、手机号或QQ冲突确认、资料补改及无需邮件；局部覆盖完整资料和pending唯一性等旧契约。本地已实现，验收与发布边界以需求17 STATE为准 |
| 图片构图与详情显隐 | 需求6 SPEC 明确列出拟覆盖条款；本地已实现；生产生效状态以实际部署记录为准 |
| 领养价格与署名 | 需求13 [SPEC](需求13-领养价格与画师展示/requirements/SPEC.md) 局部覆盖需求7的详情价格禁用；首页与列表价格继续隐藏；画师仅领养目录和详情显示。 |
| 公开站语言、X 联系与价格/SEO | 需求7 [SPEC](需求7-公开站中英切换/requirements/SPEC.md) 定义无前缀中英切换、中文 fallback、右上角语言按钮、X 分流及价格/SEO 修正；继承需求6构图与详情显隐，明确覆盖旧公开价格和相关联系条款。当前本地已实现，验证/发布状态以需求7 STATE 为准 |
| OSS 浏览器直传与 ESA 回源 | [当前允许来源](需求1-兽装工作室主页/requirements/MEDIA-PUBLICATION-POLICY.md#oss-cors) · [2026-12-20 变更与验证](需求3-站点业务简化与委托投递/implementation/notes/2026-12-20-OSS-CORS.md) |
| 部署、恢复与云验证 | [DEPLOYMENT](../docs/DEPLOYMENT.md)、[生产发布手册](需求1-兽装工作室主页/implementation/PRODUCTION-LAUNCH-HANDBOOK.md)；发布事实只认对应执行证据 |
| 停机维护页与代理错误 | [需求8 SPEC](需求8-ESA故障维护页/requirements/SPEC.md)、[ESA/Nginx 维护说明](../deploy/esa/MAINTENANCE.md)；HTML 导航兜底，业务 5xx 透传；函数与宿主机配置独立于应用镜像发布 |

## 文档职责与工作范围

- foundation 定边界；SPEC 定产品契约和验收；COPY 定文案；models 定模型映射；design 定视觉行为；PLAN 定技术路线；TASKS 定执行勾选；STATE 定当前事实。
- 用户明确的新需求可以修改指定的数据库、业务或媒体契约；历史阶段的局部限制不构成全仓库永久禁令。安全与部署基线未经明确覆盖继续继承。
- notes、截图、Review、commit、Actions run 只证明当时的工作；不能用历史摘要替代现场验证。
- `[x]` 表示有相应完成证据；`[ ]` 表示未完成；历史 `[-]` 表示按产品决策关闭，不补签独立 Review、真实手机、用户验收或生产操作。
- 新需求使用 [_template](_template/)；仅生成文档时，不将计划中的实现与验收标记为完成。
