# 开发说明

项目的当前结构、启动方法和部署要求已经整理到根目录的 `README.md`、`backend/README.md` 与 `docs/DEPLOYMENT.md`。

## 本地端口

- 前端：`3001`
- 后端：`8000`
- 独立登录页：`3002`，仅用于兼容测试

## 开发模式验证码

只有显式设置以下变量时，空验证码和响应内验证码才会启用：

```bash
PLANA_EMAIL_VERIFICATION_OPTIONAL=1 \
PLANA_EMAIL_DEV_CODE=1 \
PLANA_JWT_SECRET="$(openssl rand -hex 32)" \
node backend/server.js
```

生产环境会强制关闭两个验证码调试开关。不要在仓库、截图或日志中保存真实邮箱、密码、Token 和数据库内容。

