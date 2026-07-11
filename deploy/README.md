# 生产配置

此目录保存当前 `melboard.org` 部署所使用的可公开配置，不包含密码、Token、数据库、上传内容或 DKIM 私钥。

- `nginx/melboard.conf`：前端、API 与邮件管理页路由
- `systemd/`：后端与邮件服务
- `opendkim/`：本机 Postfix 的 DKIM 签名配置和映射

服务器私密配置位于 `/etc/melboard/*.env`，运行数据位于 `/var/lib/melboard/`。DKIM 私钥只保存在服务器 `/etc/opendkim/keys/melboard.org/`。

本机直投启用前必须满足：

1. `melboard.org`、`www`、`api`、`mail` 的 A 记录均指向服务器。
2. IP 的 PTR 指向 `mail.melboard.org`。
3. Oracle Cloud 已解除出站 TCP 25 限制。
4. SPF、DKIM、DMARC TXT 记录已发布并验证。

当前服务器需要发布的精确记录见 `DNS_REQUIRED.md`。

详细步骤与环境变量说明见根目录 `deploy_tute.md`。
