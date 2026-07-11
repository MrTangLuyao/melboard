# Melboard DNS 与邮件外部设置

以下记录对应生产服务器 `207.211.149.141`。Cloudflare 记录应先使用“仅 DNS”，待 HTTPS 与邮件验收完成后再决定是否代理网页域名；邮件主机记录不能通过普通 HTTP 代理代替 SMTP。

## A 记录

| 名称 | 类型 | 内容 |
| --- | --- | --- |
| `@` | A | `207.211.149.141` |
| `www` | A | `207.211.149.141` |
| `api` | A | `207.211.149.141` |
| `mail` | A | `207.211.149.141` |

四条 A 记录已于 2026-07-10 验证指向 `207.211.149.141`，主站与服务域名的 HTTPS 证书均已签发。

## 邮件 TXT 记录

| 名称 | 类型 | 内容 |
| --- | --- | --- |
| `@` | TXT | `v=spf1 ip4:207.211.149.141 -all` |
| `mail._domainkey` | TXT | 见下方 DKIM 值 |
| `_dmarc` | TXT | `v=DMARC1; p=none; adkim=s; aspf=s; pct=100` |

DKIM TXT 内容必须作为同一条记录保存：

```text
v=DKIM1; h=sha256; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqqHYzxkp87TGOMP+sHBBd5IFI34Q8XzfemirQES2g8NsQgM5ParoE3UxKtAYsgJJrQRieuclc/ZDxA2tnfbnZje0C/dRsLXsWuuygi09ILUtTiJF7eSXOyIrkQFsvNkVqCZyj2eEeatle7Te1RbjjMlSPsZg6bLdvYn4OiBT11xfbyGqsDpjF0CKwqcfkaDYqdkQqTyQWcxjDq+ywif/Nd0ytawOZ5095wQ/d1ZVPOYdX5xhKWU0TthzbrJyShHp8n194PifiXs9InbUcCT3hYtWJBFYpW4fo+2b4ONUc1vJEU7Zh+C/2ipioBhhlOfyUn3jdmS1VmV5AJS4VZtFDwIDAQAB
```

## Oracle Cloud 设置

1. 为 `207.211.149.141` 设置反向 DNS（PTR）：`mail.melboard.org`。
2. 提交服务限制申请，解除该实例所在租户的出站 TCP 25 限制。

Oracle 完成解封前，Postfix 会接收应用邮件但无法连接外部收件服务器。不要在此之前正式开放邮箱注册。

当前仅提供验证码外发，不接收邮件，因此不需要 MX、Dovecot 或公网开放入站 25 端口。
