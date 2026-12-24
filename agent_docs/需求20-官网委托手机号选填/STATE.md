# 状态：官网委托手机号选填与 QQ 查重

## 当前阶段

2026-12-24 本地实现与自动验证完成。范围见[规格](requirements/SPEC.md)，进度见[任务](implementation/TASKS.md)。旧版按手机号拦截官网提交的规则已由 QQ 查重替代。后台录入仍按手机号或 QQ 提示同一联系人，允许确认另建。

## 升级注意事项

发布时按手册停写、备份并按顺序执行 0064、0065 前向迁移，再开放新版写入。已有 0064 的环境只需执行后续迁移。0065 先为待处理官网申请创建 QQ 唯一索引，再移除手机号唯一索引。迁移前可用以下只读查询核对冲突组数，不输出 QQ 号。

```sql
SELECT count(*) AS conflicting_groups FROM (
  SELECT 1 FROM commission_submissions
  WHERE status = 'pending' AND origin = 'website'
  GROUP BY qq HAVING count(*) > 1
);
```

结果大于零时暂停发布，交由工作室在后台核对。未检查线上是否存在此类冲突。

## 最近验证

- 2026-12-24 pnpm check:fast（376 项核心测试）、pnpm build 和 4 项 Chrome 冒烟测试通过，涵盖空手机号、重复 QQ、修改 QQ 后用相同手机号重试、保留已上传图片及响应丢失保护。
- 仅使用虚构记录验证。截至 0065 的 SQLite 文件和备份可直接读取联系方式和体型数据。0066 起见[需求21](../需求21-委托资料加密/STATE.md)，旧备份仍按明文管理。未核验生产云盘、快照或邮件配置。
