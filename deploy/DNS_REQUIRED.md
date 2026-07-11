# Melboard DNS 与邮件外部设置

本文件是部署模板，不记录当前生产服务器 IP、真实 DKIM 公钥或服务商账号信息。请将示例值替换为自己的配置，并把生成后的私钥留在服务器上。

## Web 记录

| 名称 | 类型 | 内容 |
| --- | --- | --- |
| `@` | A/AAAA | `<WEB_SERVER_IP>` |
| `www` | CNAME | `@` |
| `api` | A/AAAA | `<API_SERVER_IP>` |

Web 记录可以使用受支持的 CDN 代理，但 API 的 CORS、真实客户端 IP 和上传大小必须随代理配置一起验收。

## 邮件记录

| 名称 | 类型 | 内容 |
| --- | --- | --- |
| `mail` | A/AAAA | `<MAIL_SERVER_IP>`，必须仅 DNS |
| `@` | MX | `10 mail.melboard.org` |
| `mail` | TXT | `v=spf1 a -all`，或按实际发件范围生成 |
| `mail._domainkey.mail` | TXT | 由邮件服务器生成的 DKIM 公钥 |
| `_dmarc.mail` | TXT | 初次观察可使用 `v=DMARC1; p=none; rua=mailto:<REPORT_ADDRESS>` |

具体记录名称取决于发件域和 DKIM selector。发布前以邮件服务器脚本输出为准，不要机械复制示例。

## DNS 之外仍要完成的事

1. 在 VPS 服务商控制台设置 PTR：`<MAIL_SERVER_IP> -> mail.melboard.org`。PTR 不能在 Cloudflare 中创建。
2. 确认服务商允许出站 TCP 25；587/465 是客户端向本服务器提交邮件，不能代替服务器之间的 25 端口投递。
3. 验证 A/PTR 正反向一致、SPF/DKIM/DMARC 通过，再逐步发送真实低频邮件建立 IP 声誉。
4. SMTP 返回 `250` 只说明对方服务器接收，不能保证进入收件箱；还要检查退信、垃圾箱和投诉率。

独立邮箱服务器的可复现配置位于 `melboard_mail_plana` 项目。
