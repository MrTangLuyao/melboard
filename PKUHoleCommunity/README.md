# 墨大树洞前端

React/Vite 前端，同时包含默认新版界面、`/classic` 经典版和 `/admin-modern` 管理台。

## 开发

需要 Node.js 24 LTS（当前锁定 `24.18.0`）及 pnpm。

```bash
pnpm install --frozen-lockfile
pnpm dev
```

默认连接 `http://localhost:8000/`。部署时复制 `.env.example`，通过 `VITE_PLANA_ROOT` 指定公开后端地址，然后运行：

```bash
pnpm build
```

构建文件生成到 `build/`，不会被 Git 跟踪。

## 隐藏开发者设置

按住 `Option`（macOS）或 `Alt`（Windows/Linux）时，页面右上角会出现“开发者设置”按钮；松开按键后入口立即消失。保持按键按下并点击后，可以覆盖 API 请求地址，也可以增加模拟网络延迟。输入 `api.melboard.org` 会自动补全为 `https://api.melboard.org/`；恢复默认后会重新使用 `VITE_PLANA_ROOT`。

设置保存在当前浏览器的 `localStorage`，保存后自动重新加载。自定义 API 会收到登录令牌和请求内容，请勿指向不可信服务器。

## 上游与许可证

本前端基于 [P 大树洞社区版](https://github.com/AllanChain/PKUHoleCommunity) 修改，并参考 [新 T 树洞](https://hole.thu.monster/) 的部分产品设计。React、IcoMoon 及其他依赖的版权归各自作者所有。

代码依照 [GNU GPL v3](LICENSE.txt) 发布。完整项目说明、安全边界与部署步骤见仓库根目录文档。
