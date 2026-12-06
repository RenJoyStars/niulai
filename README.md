<div align="center">

<img src="web/niu-mascot.png" alt="牛来海斗厅" width="84" height="84">

# 牛来海斗厅 (Niulai)

**英雄联盟「海克斯大乱斗」好友娱乐伤害尾数验牛与积分统计 Web 应用**

<p>
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-Zero%20Deps-339933?style=for-the-badge&logo=node.js&logoColor=white">
  <img alt="Realtime" src="https://img.shields.io/badge/Realtime-SSE%20Ticket-007AFF?style=for-the-badge">
  <img alt="Vision" src="https://img.shields.io/badge/Vision-GLM--4.1V%20OCR-5856D6?style=for-the-badge">
</p>

<p>
  <a href="https://renqiaoyi.cn/niulai/"><strong>在线体验</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/RenJoyStars"><strong>作者主页</strong></a>
  &nbsp;·&nbsp;
  <a href="https://space.bilibili.com/1635712630"><strong>B 站主页</strong></a>
</p>

</div>

---

## 界面预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/preview-light.png" alt="牛来海斗厅浅色模式" width="100%"><br>
      <sub><strong>浅色模式</strong> · 极简登录与 3 句话规则速览</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/preview-dark.png" alt="牛来海斗厅深色模式" width="100%"><br>
      <sub><strong>深色模式</strong> · 自动跟随系统明暗主题</sub>
    </td>
  </tr>
</table>

---

## 核心功能

- **零依赖原生架构**：单文件响应式前端（`web/index.html`）+ 原生 Node.js HTTP/SSE 后端（`backend/server.mjs`），明暗主题自适应，全面适配桌面端、平板端与手机端。
- **拍照 / 截图视觉识数**：支持房主拍照、上传截图或 `Ctrl+V` 粘贴结算图，通过视觉模型（25s 超时自动回退）提取对英雄伤害并按游戏昵称严格点对点填入，手动录入作为备用。
- **11 级递进验牛特效与音效**：从「无牛」到「牛牛」逐级爬梯演出，精准停靠本局最高牛数，内置 WebAudio 合成音效（嘲讽滑音、递进钟声、电光冲击、鞭炮齐鸣与锣鼓喧天）。
- **多人实时协同 & 房主移交**：基于短效一次性票据 SSE 实现成员进退房播报、房间实时聊天、开牌同步、转让房主、最终结算排行动画与最少次数平账流向。
- **安全与工程加固**：`crypto.scryptSync` 加盐哈希 + 30 天会话自动清理、全接口滑动窗口防刷限流、压缩防抖原子落盘、全量 XSS 转义。

---

## 本地运行

```bash
cd backend
# 可选：配置智谱视觉 API Key 以启用截图识数
export ZHIPU_API_KEY="your_api_key"
export PORT=3801
node server.mjs
```

前端静态文件位于 `web/` 目录，通过 Nginx 或任意静态服务器反代 `/niulai/svc/` 到 `http://127.0.0.1:3801` 即可运行。

运行核心算牛与结算单元测试：

```bash
node backend/test_rules.mjs
```

---

## License

© 2026 RenJoy
