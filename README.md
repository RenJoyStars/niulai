# 牛来海斗厅 (Niulai)

英雄联盟「海克斯大乱斗」好友娱乐伤害尾数验牛与积分统计 Web 应用。

- 在线体验：https://renqiaoyi.cn/niulai/
- 作者主页：https://github.com/RenJoyStars
- B 站主页：https://space.bilibili.com/1635712630

## 核心功能

- **零依赖原生架构**：单文件响应式前端（`web/index.html`）+ 原生 Node.js HTTP/SSE 后端（`backend/server.mjs`），明暗主题自适应，全面适配桌面端、平板端与手机端。
- **拍照/截图视觉识数**：支持房主拍照、上传截图或 `Ctrl+V` 粘贴结算图，通过视觉模型提取对英雄伤害并按游戏昵称严格点对点填入，手动录入作为备用。
- **11 级递进验牛特效与音效**：从「无牛」到「牛牛」逐级爬梯演出，精准停靠本局最高牛数，内置 WebAudio 合成音效（嘲讽滑音、递进钟声、电光冲击、鞭炮齐鸣与锣鼓喧天）。
- **多人实时协同**：基于 SSE 实现成员进退房状态播报、房间实时聊天、开牌同步与最终结算排行动画和最少次数平账流向。
- **主界面社区化**：集开桌卡片、动态像素牛轮播、积分/伤害/牛牛榜、可滑动最近对局、海斗厅留言板与规则试算器于一页。

## 本地运行

```bash
cd backend
# 可选：配置智谱视觉 API Key 以启用截图识数
export ZHIPU_API_KEY="your_api_key"
export PORT=3801
node server.mjs
```

前端静态文件位于 `web/` 目录，通过 Nginx 或任意静态服务器反代 `/niulai/svc/` 到 `http://127.0.0.1:3801` 即可运行。

## License

© 2026 RenJoy
