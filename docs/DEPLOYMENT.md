# 部署说明

## 推荐结构

- Nginx 或 Caddy：TLS、静态前端、请求大小限制
- Node.js：后端进程，仅监听本机或私有网络
- Node.js：独立验证码邮件进程
- PostgreSQL：仅监听本机或私有网络，使用最小权限角色和定期 custom dump
- 压缩图片目录：持久化磁盘，独立权限并与数据库同一时间点备份
- systemd 或同类进程管理器：加载环境变量并自动重启

前端构建时设置 `VITE_PLANA_ROOT` 为公开 API 地址。后端参考 `backend/.env.example`，邮件服务参考 `mail/.env.example`；不要把示例值直接当作生产密钥使用。

## 上线顺序

1. 创建专用服务账号和持久化数据目录。
2. 生成 Token 与邮箱索引密钥；配置验证码邮件投递，并开启备用 Nature 信头验证。
3. 构建前端并配置 HTTPS 反向代理。
4. 应用 PostgreSQL Schema 后使用空数据库启动，检查验证码注册、验证码重置密码、备用信头验证、登录、发帖、举报和管理台。
5. 验证真实邮件投递以及 SPF、DKIM、DMARC 和 PTR。
6. 配置数据库与上传目录的自动备份和恢复演练。

## 更新与回滚

更新前停止写入并用 `pg_dump --format=custom` 备份数据库及上传目录。先在副本上验证 Schema 与 API，再替换程序文件。回滚时程序、数据库和上传目录应恢复到同一时间点。

完整的服务器交接清单、systemd 示例和验收步骤见 [`../deploy_tute.md`](../deploy_tute.md)。
