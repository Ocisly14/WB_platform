# WB Platform

- [Meridian 投资研究工作台](investment_dashboard/README.md)
- [Financial Agent](financial_agent/README.md)

请保持两个目录并列。Dashboard 直接复用 Financial Agent 的数据工具及报告组件。

## 启动 Dashboard

在 macOS 上使用 Node.js 24 和已登录 ChatGPT 的 Codex CLI。按照 Financial Agent 的说明安装依赖，在本机配置 financial_agent/.env。行情和快讯需要 Alpaca 凭据。

```sh
cd investment_dashboard
npm ci
npm test
npm start
```

打开 [本机工作台](http://127.0.0.1:4397/)。运行数据库、个人研究记录和密钥均保存在本机。
