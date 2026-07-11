# 当前生产部署状态

更新时间：2026-07-10

## 已上线

- 服务器：`207.211.149.141`，Ubuntu 24.04 LTS
- 主站：`https://melboard.org`
- `www`：永久跳转到主站
- API：`https://api.melboard.org`
- 邮件管理：`https://mail.melboard.org/admin/`
- Node.js：独立安装于 `/opt/node26`，不影响服务器原有 Node.js 应用
- 进程：Nginx、后端、邮件服务、Postfix、OpenDKIM 均由 systemd 管理
- 证书：Let's Encrypt 自动续期已配置
- 运行数据：`/var/lib/melboard/`
- 私密环境变量：`/etc/melboard/`

现有 `drop.louie1.com` 与 PM2 服务保持不变。

## 邮件状态

应用到本机 Postfix 的投递链路已通过，邮件具有 `d=melboard.org; s=mail` 的 DKIM 签名，测试队列已清空。

真实外发仍依赖 `DNS_REQUIRED.md` 中的外部设置：

1. Cloudflare 发布 SPF、DKIM、DMARC。
2. Oracle Cloud 为服务器 IP 设置 PTR。
3. Oracle Cloud 解除出站 TCP 25 限制。

在以上三项完成前，不应将“进入本机队列”视为邮件已送达。

## 管理凭据

邮件管理密码未写入仓库，服务器上仅 root 可读取：

```bash
sudo cat /root/melboard-mail-admin-password
```

`PLANA_ADMIN_EMAILS` 当前为空；确定首位树洞管理员邮箱后，需要写入 `/etc/melboard/backend.env` 并重启 `melboard-backend`。
