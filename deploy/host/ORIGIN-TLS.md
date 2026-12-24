# 官网和管理站 HTTPS 回源

Nginx、Certbot、systemd 和 ESA 独立于应用镜像。日常更新镜像时保留现有配置。
官网和管理站分别用自己的 Host 和 SNI。保留全局 HTTP 80 兼容配置，禁止把 OSS 媒体站纳入这两条回源规则。此次不启用 mTLS，不改变安全组。HTTPS 校验不能阻止客户端绕过 ESA 直连源站。

## 首次接入

1. 在宿主机确认 nginx、openssl、/usr/local/bin/certbot、systemd 和端口，核对当前配置与模板。将配置原件备份至 root 专用目录，记录 ESA 原规则和优先级。每次更新配置先 `nginx -t`，成功后 `systemctl reload nginx`，失败则还原上一个文件再检查。保留代理故障标记、媒体和未知 Host 拒绝逻辑。
2. 无证书时按[部署清单](../../docs/DEPLOYMENT.md)第 3.5 节替换三个 Host，**跳过**取消 `# ORIGIN_TLS ` 注释的 sed 表达式，验收脚本加 `--http-only`。已服务 HTTPS 的主机严禁用首次接入配置覆盖。创建下列 webroot，以随机文件从两个域名的 HTTP 入口验证跳转后返回原文，避免缓存或登录拦截。清理本次探针。
3. 在仓库根目录以 root 执行。首次注册需同意 CA 协议。先完成模拟签发，成功后才申请正式证书。已有证书勿重复申请。

```bash
set -euo pipefail
install -d -m 755 /var/www/ditedog-acme/.well-known/acme-challenge
args=(certonly --webroot -w /var/www/ditedog-acme --preferred-challenges http
      --cert-name ditedog-origin -d ditedog.com -d admin.ditedog.com)
/usr/local/bin/certbot "${args[@]}" --dry-run
/usr/local/bin/certbot "${args[@]}"
install -m 644 deploy/host/ditedog-renew.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now ditedog-renew.timer
```

4. 按第 3.5 节渲染完整模板，启用 `# ORIGIN_TLS ` 标记行。验证双端口和证书。可在两个业务 Host 共用的 server 临时加随机路径返回 `$scheme`，禁用缓存。先让下面两条规则仅匹配各自 Host 和该路径。通过 ESA 看到 `https` 并核实规则回读后，逐条扩展到整个精确 Host，复测后移除探针并平滑重载。

| ESA 规则 | 匹配条件 | 回源 SNI |
|---|---|---|
| Ditedog-Web-Origin-TLS | `(http.host eq "ditedog.com")` | ditedog.com |
| Ditedog-Admin-Origin-TLS | `(http.host eq "admin.ditedog.com")` | admin.ditedog.com |

两条规则均使用 HTTPS、443、`OriginVerify=on`，保留原始 Host。核对官网首页及公开 API、后台跳转和登录页、媒体访问。全局开关不能代表两条具体规则的生效状态。

## 自动续期与检查

定时器每天检查两次。成功续期后先检查 Nginx 再 reload。HTTP-01 从访客 80 进入，允许跳转到同域 HTTPS，回源时仍要求证书有效。到期前检查续期结果、线上证书和服务日志，避免过期后强制校验阻断验证。下列模拟续期使用测试 CA 和当前正式证书执行部署钩子，不替换正式证书。

```bash
systemctl list-timers ditedog-renew.timer
systemctl show ditedog-renew.service -p Result
/usr/local/bin/certbot renew --cert-name ditedog-origin --dry-run --run-deploy-hooks \
  --deploy-hook '/usr/sbin/nginx -t && /usr/bin/systemctl reload nginx'
bash deploy/host/verify-http-origin.sh --public-host ditedog.com --admin-host admin.ditedog.com
```

## 回滚

- 出现握手失败、异常 5xx 或错误跳转时，先确认回环 80 两个 Host 正常，核实全局仍为 HTTP 80。在 ESA 回源规则停用受影响的上述规则，等传播后验证官网 200、后台正常跳转和媒体可用。先保留 443 和定时器，不改边缘证书。
- 如因证书过期无法续签，先恢复 80 回源，再修复续期，检查两个域名的完整信任链后重新灰度。不要在关闭校验的状态下长期使用 HTTPS。
- 仅在确认 ESA 已回退后才可撤销宿主机改动。停用 `systemctl disable --now ditedog-renew.timer`，还原事前备份的 `/etc/nginx/conf.d/ditedog.conf`，执行 `nginx -t && systemctl reload nginx`，运行上面的验收命令并附加 `--http-only`。保留证书目录、数据库、镜像和卷。
