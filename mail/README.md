# 墨大树洞邮件服务

独立的验证码邮件服务，默认监听 `127.0.0.1:8010`，管理页面位于 `/admin`。生产环境可把邮件交给本机 Postfix，也保留 AWS SES 适配。

## 能力

- 通过内部 Bearer 密钥接收验证码发送请求
- AWS SES 悉尼区域发送适配
- 本机 `sendmail`/Postfix 队列适配
- 管理密码登录
- 修改发件人名称和发件地址
- 发送固定测试邮件
- 收件域名限制与发送频率限制
- 仅保存收件人 HMAC、投递状态和提供方消息 ID

`noreply@melboard.org` 是发件身份，不是可登录收件箱。使用本机 Postfix 时仍必须配置 PTR、SPF、DKIM、DMARC，并确保云服务商允许出站 TCP 25；实际发件地址可在管理页面修改。

## 启动

```bash
cd mail
npm install
npm start
```

生产配置参考 `.env.example`。服务不会自动读取 `.env`，请使用 systemd、Docker 或其他密钥管理方式注入环境变量。

后端通过以下变量连接：

```env
PLANA_MAIL_SERVICE_URL=http://127.0.0.1:8010
PLANA_MAIL_INTERNAL_SECRET=与邮件服务完全相同的内部密钥
```

开发环境未配置 SES 时会使用 `console` 提供方：接口流程仍可验证，但不会投递真实邮件，也不会输出邮箱或验证码。
