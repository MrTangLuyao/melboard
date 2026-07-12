# Melboard 服务器部署交接

本文交给持有服务器 SSH 密钥的部署者或自动化代理使用。不要把真实域名、密码、AWS 密钥或生成后的环境变量提交到 Git。

## 1. 部署组成

默认部署前端、主后端和验证码邮件桥接服务：

| 组件 | 位置 | 建议监听 |
| --- | --- | --- |
| 前端 | `PKUHoleCommunity/` 构建产物 | 由 Caddy/Nginx 提供静态文件 |
| 主后端 | `backend/src/` 构建产物 | `127.0.0.1:8000` |
| 邮件服务 | `mail/server.js` | `127.0.0.1:8010` |

`login/` 是兼容页面，`mock-backend/` 是开发参考，均不应暴露到生产环境。

部署前向项目所有者确认四个值：

- `APP_DOMAIN`：前端域名
- `API_DOMAIN`：公开 API 域名
- `MAIL_ADMIN_DOMAIN`：邮件设置管理页域名，可不公开
- `MAIL_FROM_ADDRESS`：实际发件地址，例如 `noreply@melboard.org`

域名未确认时不要擅自修改 DNS。

## 2. 密钥与权限

分别生成以下随机值，不能复用：

```bash
openssl rand -hex 32 # PLANA_JWT_SECRET
openssl rand -hex 32 # PLANA_EMAIL_LOOKUP_SECRET
openssl rand -hex 32 # PLANA_MAIL_INTERNAL_SECRET
openssl rand -hex 32 # PLANA_MAIL_SESSION_SECRET
openssl rand -hex 32 # PLANA_MAIL_RECIPIENT_HASH_SECRET
openssl rand -base64 32 # PLANA_MAIL_ADMIN_PASSWORD
```

`PLANA_MAIL_INTERNAL_SECRET` 在主后端和邮件服务中必须完全相同。`PLANA_EMAIL_LOOKUP_SECRET` 用于生成不可逆邮箱索引，投入使用后不能随意更换，必须随服务器配置做加密备份。

创建无登录权限的专用系统用户，并准备目录：

```bash
sudo useradd --system --home /opt/melboard --shell /usr/sbin/nologin melboard
sudo install -d -o melboard -g melboard /opt/melboard
sudo install -d -o melboard -g melboard /var/lib/melboard/backend-pg/uploads/images
sudo install -d -o melboard -g melboard /var/lib/melboard/mail
sudo install -d -o root -g melboard -m 0750 /etc/melboard
```

## 3. 邮件投递

当前默认注册与密码重置方式是邮箱验证码，Nature 邮箱信头作为备用，因此生产部署不能跳过邮件服务。

推荐让验证码桥接服务通过认证 SMTP 587 把邮件提交给独立部署的 `melboard_mail_plana`。主站服务器不需要开放 SMTP 或拥有出站 25 权限；独立邮件服务器负责 DKIM 签名和最终投递，并必须配置 PTR、SPF、DKIM、DMARC及出站 TCP 25。

若无法开放 25 端口，应改用可信 SMTP 中继或 AWS SES，不能把“已进入本机队列”误认为已经送达收件箱。使用 SES 时优先使用实例角色，仅授予发件身份所需的 `ses:SendEmail`。

`noreply@melboard.org` 只是 SES 发件身份，不是邮箱账户；“邮件管理”页面登录的是本项目管理页，用于修改发件名称、发件地址和发送测试邮件。

## 4. 环境变量

创建 `/etc/melboard/mail.env`，权限设为 `0640 root:melboard`：

```env
NODE_ENV=production
HOST=127.0.0.1
PORT=8010
PLANA_MAIL_PROVIDER=smtp
PLANA_MAIL_DATA_DIR=/var/lib/melboard/mail
PLANA_MAIL_FROM_ADDRESS=noreply@mail.melboard.org
PLANA_MAIL_FROM_NAME=墨大树洞
PLANA_MAIL_RECIPIENT_DOMAINS=unimelb.edu.au,melboard.com,melboard.org
PLANA_MAIL_SMTP_HOST=mail.melboard.org
PLANA_MAIL_SMTP_PORT=587
PLANA_MAIL_SMTP_SECURE=0
PLANA_MAIL_SMTP_USER=noreply@mail.melboard.org
PLANA_MAIL_SMTP_PASSWORD=<独立邮箱密码>
PLANA_MAIL_INTERNAL_SECRET=<随机内部密钥>
PLANA_MAIL_ADMIN_PASSWORD=<强管理密码>
PLANA_MAIL_SESSION_SECRET=<随机会话密钥>
PLANA_MAIL_RECIPIENT_HASH_SECRET=<随机收件人索引密钥>
```

创建 `/etc/melboard/backend.env`：

```env
NODE_ENV=production
HOST=127.0.0.1
PORT=8000
PLANA_FRONTEND_URL=https://<APP_DOMAIN>
PLANA_DATA_DIR=/var/lib/melboard/backend
PLANA_JWT_SECRET=<随机 Token 密钥>
PLANA_EMAIL_LOOKUP_SECRET=<随机邮箱索引密钥>
PLANA_EMAIL_DOMAIN_ALLOWLIST=melboard.com,melboard.org
PLANA_ADMIN_EMAILS=<逐个列出的管理员完整邮箱，英文逗号分隔>
PLANA_EMAIL_HEADER_REGISTRATION_ENABLED=1
PLANA_EMAIL_HEADER_MAX_AGE_SECONDS=172800
PLANA_NATURE_DKIM_DOMAINS=nature.com,springernature.com,springer.com,macmillan.com,macmillaneducation.com
PLANA_EMAIL_CODE_REGISTRATION_ENABLED=1
PLANA_MAIL_SERVICE_URL=http://127.0.0.1:8010
PLANA_MAIL_INTERNAL_SECRET=<与邮件服务相同的内部密钥>
PLANA_EMAIL_VERIFICATION_OPTIONAL=0
PLANA_EMAIL_DEV_CODE=0
```

墨大邮箱与 `melboard.org` 规则已内置，并接受各自子域名。`PLANA_EMAIL_DOMAIN_ALLOWLIST` 只额外允许注册，不会自动授予管理员权限；管理员必须同时出现在 `PLANA_ADMIN_EMAILS` 的精确邮箱列表中。

## 5. 安装与构建

服务器安装 Node.js 24 LTS 和 pnpm 11。将仓库检出到 `/opt/melboard`，然后执行：

```bash
cd /opt/melboard/mail
npm ci --omit=dev

cd /opt/melboard/PKUHoleCommunity
pnpm install --frozen-lockfile
VITE_PLANA_ROOT=https://<API_DOMAIN>/ pnpm build
```

正式部署仍建议显式指定 `VITE_PLANA_ROOT`，这样构建日志能够清楚记录目标 API：

```bash
VITE_PLANA_ROOT=https://api.melboard.org/ pnpm build
```

前端同时有运行环境兜底：页面位于 `localhost`、`127.0.0.1` 或 `::1` 时使用本地 API，其他域名使用生产 API。生产页面还会丢弃浏览器中遗留的 localhost 开发者覆盖值。这层保护用于避免误构建导致全站 `Failed to fetch`，不能代替部署时的明确配置和上线验收。

构建后只让反向代理读取 `PKUHoleCommunity/build/`。不要部署源码中的 `.env`、数据库备份、测试数据或 `node_modules` 到 Web 根目录。

## 6. systemd

创建 `/etc/systemd/system/melboard-mail.service`：

```ini
[Unit]
Description=Melboard mail service
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=melboard
Group=melboard
WorkingDirectory=/opt/melboard/mail
EnvironmentFile=/etc/melboard/mail.env
ExecStart=/usr/bin/node server.js
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/melboard/mail

[Install]
WantedBy=multi-user.target
```

创建 `/etc/systemd/system/melboard-backend.service`：

```ini
[Unit]
Description=Melboard PostgreSQL backend
After=network-online.target postgresql.service
Wants=network-online.target
Requires=postgresql.service

[Service]
Type=simple
User=melboard
Group=melboard
WorkingDirectory=/opt/melboard/backend-pg
EnvironmentFile=/etc/melboard/backend.env
ExecStart=/opt/node24/bin/node dist/server.js
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/melboard/backend-pg

[Install]
WantedBy=multi-user.target
```

确认 `/usr/bin/node` 与服务器实际路径一致，然后启用：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now melboard-mail melboard-backend
```

## 7. 反向代理

- `APP_DOMAIN`：提供前端构建产物，所有前端路由回退到 `index.html`。
- `API_DOMAIN`：代理到 `127.0.0.1:8000`，限制请求体大小并保留真实客户端 IP。
- 邮件桥接服务默认不暴露公网；如确实需要远程管理页，应另设受 VPN、Cloudflare Access 或固定 IP 保护的管理域名。`/v1/send-verification` 不应经过公网代理。
- 全部域名启用 HTTPS、HSTS 和安全响应头。
- 独立 Roundcube 网页邮箱由 `melboard_mail_plana` 所在服务器提供，不应反向代理到主站的 8010 端口。

不要直接公开 8000、8010 端口。若前端与 API 不同源，确认 `PLANA_FRONTEND_URL` 与最终前端地址完全一致。

## 8. 上线验收

1. `curl http://127.0.0.1:8000/api/health` 返回成功。
2. 注册和重置密码默认选择“邮箱验证（推荐）”，并可切换到“邮箱信头验证（备用）”。
3. 验证码可以正常投递；最近 48 小时内由 Nature 签名、收件人为墨大邮箱的信头也可以使用，篡改或重复使用会被拒绝。
4. 白名单域名用户可以注册，但只有 `PLANA_ADMIN_EMAILS` 中的精确邮箱获得管理员权限。
5. 非白名单域名被拒绝。
6. 管理接口与数据库均不展示或保存明文邮箱。
7. 新版、经典版、管理台、发帖、回复、举报和封禁流程通过。
8. 关闭浏览器开发工具中的慢速网络模拟后，再做一次真实移动网络测试。

## 9. 备份与更新

使用 `pg_dump --format=custom` 备份 PostgreSQL，同时备份 `/var/lib/melboard/backend-pg/uploads`、`/var/lib/melboard/mail` 与加密后的 `/etc/melboard`。备份必须包含 `PLANA_EMAIL_LOOKUP_SECRET` 和 PostgreSQL 凭据，并定期做恢复演练。

更新前停止写入、备份数据，在副本上验证 Schema 与 API，再替换程序并重启。不要把生产数据库拷回公开仓库。出现问题时同步回滚程序、PostgreSQL dump 和上传文件到同一时间点。
