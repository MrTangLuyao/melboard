# PostgreSQL + TypeScript 迁移

生产服务已经迁移到 `src/` 中的 Fastify + TypeScript + PostgreSQL 后端。`server.js` 仅保留为旧 SQLite 数据格式和接口行为的迁移参考。

TypeScript 本身不会让 Node.js 执行更快；本次性能收益来自异步 PostgreSQL 连接池、查询索引、批量查询、异步文件 I/O、Fastify 校验与服务端图片压缩。

## 新结构

```text
src/
  app.ts                    Fastify、CORS、全局限流
  config.ts                 环境变量与资源上限
  db/pool.ts                PostgreSQL 连接池和事务
  db/schema.sql             表、索引和消息保留触发器
  modules/auth/             Token 与用户鉴权
  modules/posts/            避免 N+1 的帖子查询
  modules/messages/         每用户最多 50 条系统消息
  modules/images/           WebP 强压缩与异步原子写入
  modules/admin/            管理统计查询
  scripts/                  建表和 SQLite 数据迁移
```

## 准备数据库

使用 PostgreSQL 16 或更高版本，数据库只监听本机或私有网络：

```sql
CREATE ROLE melboard LOGIN PASSWORD '<随机强密码>';
CREATE DATABASE melboard OWNER melboard;
```

复制 `.env.example` 中的 PostgreSQL 配置，通过 systemd 环境文件提供 `DATABASE_URL`、`PLANA_JWT_SECRET` 和图片目录。不要把真实连接串提交到 Git。

```bash
npm ci
npm run db:schema
npm run typecheck
npm run build:pg
```

## 导入 SQLite

先停止写入并创建经过恢复验证的备份。默认命令拒绝向非空 PostgreSQL 导入：

```bash
PLANA_SQLITE_PATH=/var/lib/melboard/backend/plana.sqlite \
PLANA_IMAGE_DIR=/var/lib/melboard/backend-pg/uploads/images \
npm run db:migrate:sqlite -- --images
```

只有明确要覆盖测试数据库时才使用 `--replace`。迁移在一个 PostgreSQL 事务和一个 SQLite 读事务中完成；旧图片会重新压缩为 WebP，原文件不会删除。

## 并行验收与切换

```bash
PORT=8002 npm run dev:pg
curl http://127.0.0.1:8002/api/health
```

认证注册、密码重置、旧 Token、发帖互动、举报、公告、系统消息和管理动作均已迁移。正式切换仍应先在独立端口完成只读对比和一次性测试数据库的写入回归，再停止旧服务、用 `--replace --images` 做最后导入并切换 8000 端口。回滚必须同时恢复程序、数据库和图片目录到同一时间点。

切换完成并验证后，用 custom dump 留存 PostgreSQL 恢复点：

```bash
sudo -u postgres pg_dump --format=custom --no-owner --no-acl melboard \
  > melboard-postgresql.dump
pg_restore --list melboard-postgresql.dump >/dev/null
```

## 存储策略

- 每个用户最多保留 50 条系统消息；应用层和数据库触发器双重执行。
- 全局系统消息同样最多保留 50 条。
- 图片最大输入 12 MiB、最长边 1280、默认 WebP 质量 52，超过 450 KiB 会继续降低尺寸和质量。
- 帖子和回复不自动按用户删除；它们属于社区内容，若要设置生命周期，应单独制定产品规则和归档策略。
