<p align="center">
  <img src="web/niu-mascot.png" alt="牛来海斗厅" width="76" height="76">
</p>

<h1 align="center">牛来海斗厅</h1>

<p align="center">
  <strong>英雄联盟「海克斯大乱斗」好友娱乐伤害尾数验牛与积分统计应用</strong><br>
  <sub>零依赖 Node.js · SSE 实时同步 · 视觉截图识数 · 明暗双主题自适应</sub>
</p>

<p align="center">
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-Zero%20Deps-1D1D1F?style=flat-square">
  <img alt="Realtime" src="https://img.shields.io/badge/Realtime-SSE-0071E3?style=flat-square">
  <img alt="Vision" src="https://img.shields.io/badge/Vision-OCR-6E6E73?style=flat-square">
</p>

<p align="center">
  <a href="https://renqiaoyi.cn/niulai/">在线体验</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/RenJoyStars">作者主页</a>
  &nbsp;·&nbsp;
  <a href="https://space.bilibili.com/1635712630">B 站主页</a>
</p>

<p align="center">
  <img src="docs/preview-light.png" alt="牛来海斗厅浅色模式" width="48%">
  &nbsp;
  <img src="docs/preview-dark.png" alt="牛来海斗厅深色模式" width="48%">
</p>

---

## 核心特性

| 模块 | 说明 |
| :--- | :--- |
| **零依赖全栈架构** | 单文件响应式前端（`web/index.html`）+ 原生 Node.js HTTP/SSE 后端（`backend/server.mjs`），无构建依赖 |
| **截图视觉识数** | 支持拍照、传图或 `Ctrl+V` 粘贴结算图，调用视觉模型自动提取对英雄伤害并按昵称精准回填 |
| **实时验牛与清算** | 自动完成 5 位数验牛（蓝 3 凑十 · 金 2 算牛 · 灰无牛）、擂主判定、倍率结算与最优转账清算 |
| **分段聚焦界面** | Apple 极简架构：居中大厅舞台、无框统计参数条，积分榜 / 最近对局 / 留言板 / 规则试算分段切换 |

## 快速开始

```bash
cd backend
node server.mjs
# 默认监听本地端口，通过 Nginx 反向代理至站点子路径即可
```

## 开源协议

仅供好友娱乐积分统计使用，基于 [MIT License](LICENSE) 开源。
