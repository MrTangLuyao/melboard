# 墨大树洞

面向墨尔本大学学生的匿名社区实验项目。仓库同时保留新版界面和经典版界面，共用同一套账号、内容和管理后端。

## 已有功能

- 新版树洞：`/`
- 经典版：`/classic`
- 管理台：`/admin-modern`
- 邮箱注册、密码登录、Token 登录及登录失败限流
- 发帖、回复、Markdown、标签、搜索、关注、投票和系统消息
- 举报处理、限时或永久封禁、公告管理和后台事件记录
- SQLite 持久化、图片上传及普通用户发帖频率限制
- 桌面端与移动端响应式界面、深浅色主题和 Material 涟漪反馈

## 目录

| 目录 | 用途 |
| --- | --- |
| `PKUHoleCommunity/` | React/Vite 前端，包含新版与经典版 |
| `backend/` | Node.js + SQLite 后端 |
| `mail/` | 独立验证码邮件服务与发件设置管理页 |
| `login/` | 可选的旧式独立登录页，仅作兼容用途 |
| `mock-backend/` | 早期模拟服务，仅供开发参考 |

## 本地运行

需要 Node.js 26 或更高版本，并安装 pnpm。

先启动开发邮件服务。`console` 模式不会真正发信，也不会在终端输出邮箱或验证码：

```bash
cd mail
npm ci
PLANA_MAIL_INTERNAL_SECRET="local-mail-internal-secret-0123456789" \
PLANA_MAIL_ADMIN_PASSWORD="LocalMailAdmin123" \
PLANA_MAIL_SESSION_SECRET="local-mail-session-secret-0123456789" \
PLANA_MAIL_RECIPIENT_HASH_SECRET="local-recipient-hash-secret-012345" \
npm start
```

再启动后端：

```bash
cd backend
PLANA_JWT_SECRET="$(openssl rand -hex 32)" \
PLANA_EMAIL_LOOKUP_SECRET="$(openssl rand -hex 32)" \
PLANA_MAIL_SERVICE_URL="http://127.0.0.1:8010" \
PLANA_MAIL_INTERNAL_SECRET="local-mail-internal-secret-0123456789" \
PLANA_EMAIL_DEV_CODE=1 \
node server.js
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
3. 配置 `mail/` 服务及 AWS SES 发件域名后再开放邮箱注册，生产环境不要使用开发验证码开关。
4. 使用 HTTPS 和反向代理，并限制数据库、上传目录及管理接口的服务器访问权限。
5. 定期备份 SQLite 与上传文件，并先完成恢复演练。
6. 阅读 [`SECURITY.md`](SECURITY.md)、[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) 和 [`deploy_tute.md`](deploy_tute.md)。

## 开源与致谢

本项目基于 [P 大树洞社区版](https://github.com/AllanChain/PKUHoleCommunity) 继续开发，并参考了 [新 T 树洞](https://hole.thu.monster/) 的部分产品思路。界面使用 React，经典版图标来自 IcoMoon。感谢所有上游作者和贡献者。

项目主页：[MrTangLuyao/melboard](https://github.com/MrTangLuyao/melboard)。本项目依照 [GNU GPL v3](LICENSE) 开源。发布衍生版本时请保留许可证、版权信息及上游项目署名。
