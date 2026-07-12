# 参与贡献

提交改动前请先说明问题和预期行为，并尽量让每次改动保持单一目的。

前端改动至少运行：

```bash
cd PKUHoleCommunity
pnpm build
```

后端改动至少运行：

```bash
cd backend
npm test
npm run typecheck
npm run build:pg
```

请勿在测试数据、截图、日志或提交记录中包含真实邮箱、Token 和其他个人信息。涉及匿名性、鉴权、举报或封禁行为的改动，应同时说明安全影响和验证方法。
