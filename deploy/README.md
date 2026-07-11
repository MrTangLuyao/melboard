# 部署配置模板

此目录保存可公开的部署模板，不包含密码、Token、数据库、上传内容、生产 IP 或 DKIM 私钥。使用前应按自己的域名、Node.js 路径和证书位置调整。

- `nginx/melboard.conf`：前端与 API 路由示例
- `systemd/`：后端与邮件服务
- `opendkim/`：仅在选择本机 Postfix 直投时使用的 DKIM 示例

服务器私密配置位于 `/etc/melboard/*.env`，运行数据位于 `/var/lib/melboard/`。DKIM 私钥只保存在服务器 `/etc/opendkim/keys/melboard.org/`。

推荐通过认证 SMTP 连接独立的 `melboard_mail_plana`。如果改用本机直投，仍必须满足：

1. Web、API 和邮件 DNS 指向各自实际服务器。
2. IP 的 PTR 指向 `mail.melboard.org`。
3. Oracle Cloud 已解除出站 TCP 25 限制。
4. SPF、DKIM、DMARC TXT 记录已发布并验证。

通用 DNS 记录说明见 `DNS_REQUIRED.md`。

详细步骤与环境变量说明见根目录 `deploy_tute.md`。
