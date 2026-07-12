# 墨大树洞

面向墨尔本大学学生的匿名社区实验项目。仓库同时保留新版界面和经典版界面，共用同一套账号、内容和管理后端。

## 已有功能

- 新版树洞：`/`
- 经典版：`/classic`
- 管理台：`/admin-modern`
- 邮箱验证码注册、备用邮箱信头验证、密码登录、Token 登录及登录失败限流
- 发帖、回复、Markdown、标签、搜索、关注、投票和系统消息
- 举报处理、限时或永久封禁、公告管理和后台事件记录
- PostgreSQL 持久化、服务端图片强压缩及普通用户发帖频率限制
- 桌面端与移动端响应式界面、深浅色主题和 Material 涟漪反馈

## 目录

| 目录 | 用途 |
| --- | --- |
| `PKUHoleCommunity/` | React/Vite 前端，包含新版与经典版 |
| `backend/` | Fastify + TypeScript + PostgreSQL 后端 |
| `mail/` | 独立验证码邮件服务与发件设置管理页 |
| `login/` | 可选的旧式独立登录页，仅作兼容用途 |
| `mock-backend/` | 早期模拟服务，仅供开发参考 |

## 本地运行

需要 Node.js 24 LTS（当前锁定 `24.18.0`）并安装 pnpm。

先准备 PostgreSQL，参考 [`backend/POSTGRES_MIGRATION.md`](backend/POSTGRES_MIGRATION.md) 建库并应用 Schema。默认使用邮箱验证码注册，需同时配置并启动 `mail/` 邮件桥接服务：

```bash
cd backend
npm ci
DATABASE_URL=postgresql://melboard:<password>@127.0.0.1:5432/melboard npm run db:schema
npm run build:pg
DATABASE_URL=postgresql://melboard:<password>@127.0.0.1:5432/melboard npm run start:pg
```

再启动前端：

```bash
cd PKUHoleCommunity
pnpm install --frozen-lockfile
pnpm dev
```

默认前端地址为 `http://127.0.0.1:3001`，后端地址为 `http://localhost:8000`。自定义后端地址请复制 `PKUHoleCommunity/.env.example` 并设置 `VITE_PLANA_ROOT`。

## 开发者设置

在前端任意页面按住 `Option`（macOS）或 `Alt`（Windows/Linux），右上角会出现“开发者设置”按钮。必须保持按键按下并点击按钮；松开按键后，入口会立即消失。打开设置窗口后即可松开按键：

- **请求地址**：覆盖构建时的 `VITE_PLANA_ROOT`。可以直接输入 `api.melboard.org`，保存时会自动转换为 `https://api.melboard.org/`。
- **附加请求延迟**：为每次请求增加 `0–5000` 毫秒延迟，用于检查慢速网络下的加载效果。
- **恢复默认**：清除当前浏览器保存的覆盖值，重新使用构建配置。

保存后页面会自动重新加载。设置仅保存在当前浏览器中；自定义请求地址会接收到你的登录令牌和请求内容，只应填写你信任的服务器。

## 部署前必读

1. 使用足够长且随机生成的 `PLANA_JWT_SECRET`，不要提交真实 `.env`。
2. 设置 `PLANA_ADMIN_EMAILS`；未设置时不会自动产生管理员。
3. 默认开放邮箱验证码注册，Nature 邮箱信头作为备用方式；生产环境必须配置 `mail/` 服务与可靠的 SMTP 投递，且不要使用开发验证码开关。
4. 使用 HTTPS 和反向代理，并限制数据库、上传目录及管理接口的服务器访问权限。
5. 定期用 `pg_dump --format=custom` 备份 PostgreSQL，并同时备份上传文件和密钥；先完成恢复演练。
6. 阅读 [`SECURITY.md`](SECURITY.md)、[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) 和 [`deploy_tute.md`](deploy_tute.md)。

这次从原型走到线上时遇到的真实问题、错误判断和排障方法记录在 [`experience.md`](experience.md)。准备部署或接手维护前建议先读一遍。

## 服务器管理员命令

管理员维护使用服务器终端中的 `backend/admin-cli.js`，不会提供 HTTP 接口，也不会出现在任何前端页面。生产服务器使用 Node.js 24 LTS 执行：

```bash
cd /opt/melboard/backend-pg
```

授予、撤销和查询管理员权限：

```bash
sudo /opt/node24/bin/node admin-cli.js grant-admin user@student.unimelb.edu.au
sudo /opt/node24/bin/node admin-cli.js revoke-admin user@student.unimelb.edu.au
sudo /opt/node24/bin/node admin-cli.js status user@student.unimelb.edu.au
```

权限发生变化后，该账号现有登录状态会失效，需要重新登录。命令只使用邮箱计算不可逆索引，不会把明文邮箱写入数据库。

限时封禁、永久封禁和解封：

```bash
sudo /opt/node24/bin/node admin-cli.js ban user@student.unimelb.edu.au \
  --days 7 --reason "封禁原因"

sudo /opt/node24/bin/node admin-cli.js ban user@student.unimelb.edu.au \
  --days 0 --reason "永久封禁原因"

sudo /opt/node24/bin/node admin-cli.js unban user@student.unimelb.edu.au
```

`--days 0` 表示永久封禁。管理员账号不能直接封禁，必须先撤销其管理员权限。

生成完整备份：

```bash
sudo /opt/node24/bin/node admin-cli.js backup
```

默认归档到 `/var/backups/melboard/`，包含 PostgreSQL 自包含备份、上传文件、邮件服务数据库、生产环境配置和 DKIM 私钥。归档权限为 `0600`，并归运行 `sudo` 的管理员账号所有。也可以指定目录：

```bash
sudo /opt/node24/bin/node admin-cli.js backup --output /安全的备份目录
```

在自己的电脑上下载归档：

```bash
scp ubuntu@服务器地址:/var/backups/melboard/melboard-backup-时间戳.tar.gz ./
```

备份含有生产密钥，下载后必须加密保存，禁止提交到 Git、网盘公开目录或发送给无关人员。确认本地备份可用后，应删除服务器上不再需要的旧归档。

## 开源与致谢

本项目基于 [P 大树洞社区版](https://github.com/AllanChain/PKUHoleCommunity) 继续开发，并参考了 [新 T 树洞](https://hole.thu.monster/) 的部分产品思路。界面使用 React，经典版图标来自 IcoMoon。感谢所有上游作者和贡献者。

项目主页：[MrTangLuyao/melboard](https://github.com/MrTangLuyao/melboard)。本项目依照 [GNU GPL v3](LICENSE) 开源。发布衍生版本时请保留许可证、版权信息及上游项目署名。
