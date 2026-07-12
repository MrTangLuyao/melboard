# 墨大树洞后端

基于 Fastify、TypeScript 和 PostgreSQL 的后端，提供账号、树洞、回复、关注、消息、举报、封禁和公告接口。

## 本地启动

需要 Node.js 24 LTS（当前锁定 `24.18.0`）。

```bash
cd backend
npm ci
npm run db:schema
npm run build:pg
npm run start:pg
```

默认监听 `http://127.0.0.1:8002`；生产环境通常通过 `PORT=8000` 覆盖。数据库由 `DATABASE_URL` 指定，上传内容保存在 `PLANA_IMAGE_DIR`，均不会被 Git 跟踪。

## PostgreSQL 与 TypeScript

`src/` 是正式后端，包含异步连接池、事务、完整 Schema、旧 SQLite 一次性导入、每用户 50 条系统消息保留、图片 WebP 强压缩和兼容旧前端的 API。完整部署与历史迁移步骤见 [`POSTGRES_MIGRATION.md`](POSTGRES_MIGRATION.md)。`server.js` 只保留为历史迁移参考，不应再用于生产。

本地调试时如需跳过邮箱验证码，可显式加入：

```bash
PLANA_EMAIL_VERIFICATION_OPTIONAL=1 PLANA_EMAIL_DEV_CODE=1 npm run dev:pg
```

这两个开关在 `NODE_ENV=production` 时始终无效。

## 配置

参考 [`.env.example`](.env.example)。服务本身不会自动读取 `.env`，请通过 systemd、Docker、进程管理器或 shell 注入环境变量。

- `PORT`：监听端口，默认 `8000`
- `HOST`：监听地址，默认 `0.0.0.0`
- `DATABASE_URL`：PostgreSQL 连接串，只通过服务器环境文件提供
- `PLANA_PG_POOL_MAX`：连接池上限，默认 20
- `PLANA_IMAGE_DIR`：压缩后图片目录
- `PLANA_FRONTEND_URL`：前端公开地址
- `PLANA_JWT_SECRET`：Token 签名密钥；生产环境至少 32 个字符
- `PLANA_EMAIL_LOOKUP_SECRET`：邮箱不可逆索引密钥；生产环境至少 32 个字符，投入使用后不得随意更换
- `PLANA_EMAIL_DOMAIN_ALLOWLIST`：除内置的墨大与 `melboard.org` 外，额外允许注册的域名，例如 `melboard.com`
- `PLANA_ADMIN_EMAILS`：授予管理员权限的精确邮箱列表；域名白名单本身不会授予权限
- `PLANA_MAIL_SERVICE_URL`：独立邮件服务地址，例如 `http://127.0.0.1:8010`
- `PLANA_MAIL_INTERNAL_SECRET`：后端与邮件服务共享的内部鉴权密钥
- `PLANA_EMAIL_VERIFICATION_OPTIONAL`：仅开发环境可设为 `1`，允许验证码留空
- `PLANA_EMAIL_DEV_CODE`：仅开发环境可设为 `1`，在接口响应中返回验证码

## 邮箱验证码

验证码的生成、哈希保存、有效期、尝试次数和校验已经实现，真实投递由 [`../mail`](../mail) 服务承担。只有启用验证码注册时才需要配置邮件服务；后端不会把验证码写入日志。

用户邮箱只以 HMAC 索引保存在数据库中，管理接口不会返回邮箱。默认允许 `unimelb.edu.au`、`melboard.org` 及其子域名注册；额外白名单也安全支持子域，但不会接受 `evilmelboard.org` 这样的相似后缀。管理员权限必须再通过 `PLANA_ADMIN_EMAILS` 精确授予。

## 注册验证方式

注册页提供两种方式：默认的“邮箱验证（推荐）”和“邮箱信头验证（备用）”。

重置密码页使用相同的两种方式。验证码或信头验证成功后会更新密码、递增账号令牌版本并使其他设备上的旧 Token 失效；同一份信头不能重复用于重置密码。

邮箱信头验证要求用户从 Nature 账号重置邮件中复制完整信头。后端会通过 DNS 获取 Nature/Springer Nature 的 DKIM 公钥，校验签名保护的 `From`、`To`、`Subject` 和 `Date` 字段，并从签名后的 `To` 字段提取注册邮箱。信头只在请求内存中存在，不写入数据库或日志；数据库仅记录不可逆邮箱标识和防重放指纹。默认只接受最近 48 小时内的邮件。

- `PLANA_EMAIL_HEADER_REGISTRATION_ENABLED`：设为 `0` 可关闭信头注册，默认开启。
- `PLANA_EMAIL_HEADER_MAX_AGE_SECONDS`：Nature 邮件允许的最大年龄，默认 172800 秒。
- `PLANA_NATURE_DKIM_DOMAINS`：可信 Nature DKIM 签名域名列表。
- `PLANA_EMAIL_CODE_REGISTRATION_ENABLED`：设为 `1` 开放验证码注册与密码重置；生产环境必须同时配置邮件服务。

## 数据

服务不会写入演示用户、帖子或公告。首次启动前运行 `npm run db:schema`。备份时应使用 PostgreSQL custom dump，并同时备份 `PLANA_IMAGE_DIR` 与 `/etc/melboard/backend.env`；恢复前应先停止写入。

## 管理员终端工具

`admin-cli.js` 是仅供服务器终端使用的 PostgreSQL 维护工具，不注册网络路由。生产环境默认读取 `/etc/melboard/backend.env`，本地使用其他配置时可附加 `--env /path/to/backend.env`。

```bash
node admin-cli.js grant-admin <邮箱>
node admin-cli.js revoke-admin <邮箱>
node admin-cli.js status <邮箱>
node admin-cli.js ban <邮箱> --days 7 --reason "原因"
node admin-cli.js ban <邮箱> --days 0 --reason "永久封禁原因"
node admin-cli.js unban <邮箱>
node admin-cli.js backup [--output /var/backups/melboard]
```

备份使用 `pg_dump --format=custom` 创建一致性快照。完整归档包含恢复账号索引所需的生产密钥，因此文件权限固定为 `0600`；下载后必须作为敏感文件保管。
