# 手机 Termux 运行假人（4U4N 专用）

4U4N 会拦境外机房 IP（GitHub Codespaces 实测零数据包秒断），所以假人要在
国内家用网络跑。手机 Termux 是最省事的：用你自己的网络进服，和真人无区别。

## 一次性安装
1. 装 Termux（F-Droid 版，不要用 Play 商店的旧版）
2. 打开 Termux，依次执行：
   pkg update && pkg install nodejs-lts unzip
   termux-setup-storage
3. 把 mc-bot-termux.zip 放到手机 Download 文件夹，然后：
   cd ~ && unzip ~/storage/downloads/mc-bot-termux.zip -d mc-bot && cd mc-bot
   npm install
4. 填配置：cp .env.example .env 后用 nano .env 修改：
   MC_HOST=4u4n.top
   MC_VERSION=26.1
   MC_USERNAME=PorterFake01
   MC_LOGIN_PASSWORD=你给假人定的密码
   （AI 可选：AI_BASE_URL / AI_API_KEY / AI_MODEL）
   保存：Ctrl+O 回车，Ctrl+X 退出

## 每次使用
cd ~/mc-bot && npm start
看到「收到对话框…已回对话框按钮」和「已进服」就是成功。
停止：Ctrl+C。挂机时手机插电、Termux 保持前台或开 wakelock：
termux-wake-lock

## 注意
- 假人是新账号，首次进服对话框是「注册」，bot 会用 MC_LOGIN_PASSWORD
  自动填两个密码框并勾选同意条款。密码记好，条款说忘密码找回很麻烦。
- 服务条款：每人最多 2 个账号（主号+1 小号），假人占小号名额。
- 先跑探针验证网络：MC_HOST=4u4n.top MC_VERSION=26.1 node probe.js
  能看到数据包统计不为空，说明手机网络不被拦。
