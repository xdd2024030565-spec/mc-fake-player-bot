# MC 假人 bot（Java 版，Codespaces 部署）

挂机防踢 + 掉线退避重连 + 死亡复活 + AuthMe 登录 + 可选 AI 聊天回复（被 @ 或私聊才调用，限频防刷费）。

## 在 GitHub Codespaces 运行

1. 先把账号的空闲超时调到最大：GitHub 头像 → Settings → Codespaces → Default idle timeout 填 `240`（分钟）保存。注意只对之后新建的 codespace 生效。
2. 在本仓库页面点 Code → Codespaces → Create codespace on main，机器选 2 核（免费额度每月约 60 小时）。
3. 配置二选一：
   - 推荐：仓库 Settings → Secrets and variables → Codespaces，添加 `MC_HOST`、`MC_PORT`、`MC_USERNAME`、`MC_AUTH`、`MC_VERSION`、`MC_LOGIN_PASSWORD`、`AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL`。新建 codespace 后自动注入环境变量，bot 直接读。
   - 或在 codespace 终端里 `cp .env.example .env` 后填 .env（不要提交到仓库）。
4. 终端运行 `npm start`。正版服（MC_AUTH=microsoft）首次启动按终端提示用设备码登录微软账号。
5. 用完在 github.com/codespaces 手动 Stop，省免费额度；不操作的话空闲超时后自动停。

## 注意

- 先确认目标服务器规则允许假人挂机。
- 密码和 API key 只填 Secrets 或 .env，不要发聊天、不要提交仓库。
- Codespaces 是开发环境，单次最长运行 12 小时，空闲超时上限 4 小时，不适合 24 小时挂机。
