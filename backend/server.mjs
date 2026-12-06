import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3801);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const STORE_PATH = path.join(DATA_DIR, "store.json");
const AVATAR_DIR = path.join(DATA_DIR, "avatars");
const ZHIPU_API_KEY = (process.env.ZHIPU_API_KEY || "").trim();

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(AVATAR_DIR, { recursive: true });

function getUserAvatarUrl(userOrId) {
  const u = typeof userOrId === "string" ? store?.users?.[userOrId] : userOrId;
  if (!u || !u.avatarVer) return "";
  return `/niulai/svc/avatars/${encodeURIComponent(u.id)}?v=${u.avatarVer}`;
}

function serializeUserBasic(u) {
  return { id: u.id, nickname: u.nickname, avatarUrl: getUserAvatarUrl(u) };
}

// ============================================================================
// 核心规则引擎
// ============================================================================

export function digitRank(d) {
  return d === 0 ? 10 : d;
}

export function compareDealerPriority(damageA, damageB) {
  const sA = String(Math.max(0, Math.floor(Number(damageA) || 0)));
  const sB = String(Math.max(0, Math.floor(Number(damageB) || 0)));
  const maxLen = Math.max(sA.length, sB.length);
  for (let i = 1; i <= maxLen; i++) {
    const chA = i <= sA.length ? Number(sA[sA.length - i]) : -1;
    const chB = i <= sB.length ? Number(sB[sB.length - i]) : -1;
    const rA = chA === -1 ? 0 : digitRank(chA);
    const rB = chB === -1 ? 0 : digitRank(chB);
    if (rA !== rB) return rA - rB;
  }
  return damageA - damageB;
}

export function evaluateHand(rawDamage) {
  const dmg = Math.max(0, Math.floor(Number(rawDamage) || 0));
  const rawStr = String(dmg);
  const isUnderFive = dmg < 10000;
  const isOverFive = dmg >= 100000;

  if (isUnderFive) {
    return {
      rawDamage: dmg,
      isUnderFive: true,
      isOverFive: false,
      fiveDigits: rawStr.split("").map(Number),
      level: 0,
      label: "无牛（不足五位）",
      shortLabel: "无牛",
      multiplier: 1,
      tripleIndices: [],
      pairIndices: [],
    };
  }

  const fiveStr = rawStr.slice(-5);
  const digits = fiveStr.split("").map(Number);

  let bestLevel = 0;
  let bestTriple = [];
  let bestPair = [];

  for (let i = 0; i < 5; i++) {
    for (let j = i + 1; j < 5; j++) {
      for (let k = j + 1; k < 5; k++) {
        const sum3 = digits[i] + digits[j] + digits[k];
        if (sum3 % 10 === 0) {
          const pair = [];
          for (let m = 0; m < 5; m++) {
            if (m !== i && m !== j && m !== k) pair.push(m);
          }
          const sum2 = digits[pair[0]] + digits[pair[1]];
          const rem = sum2 % 10;
          const level = rem === 0 ? 10 : rem;
          if (level > bestLevel) {
            bestLevel = level;
            bestTriple = [i, j, k];
            bestPair = pair;
          }
        }
      }
    }
  }

  const labelMap = [
    "无牛", "牛一", "牛二", "牛三", "牛四",
    "牛五", "牛六", "牛七", "牛八", "牛九", "牛牛",
  ];
  const multiplier = bestLevel === 10 ? 3 : (bestLevel >= 7 ? 2 : 1);

  return {
    rawDamage: dmg,
    isUnderFive: false,
    isOverFive,
    fiveDigits: digits,
    level: bestLevel,
    label: labelMap[bestLevel],
    shortLabel: labelMap[bestLevel],
    multiplier,
    tripleIndices: bestTriple,
    pairIndices: bestPair,
  };
}

export function settleRound(entries, options = {}) {
  const baseScore = Math.max(1, Math.min(100, Number(options.baseScore) || 5));
  const dealerCapEnabled = Boolean(options.dealerCapEnabled);
  const dealerCapValue = Math.max(baseScore, Number(options.dealerCapValue) || baseScore * 3);
  const manualDealerId = options.manualDealerId || null;

  if (!Array.isArray(entries) || entries.length < 2) {
    throw new Error("至少需要 2 名玩家");
  }

  const evaluated = entries.map((e) => {
    const hand = evaluateHand(e.damage);
    return {
      playerId: String(e.playerId),
      name: String(e.name),
      hero: String(e.hero || "").trim(),
      ...hand,
      isDealer: false,
      vsDealer: "dealer",
      delta: 0,
      note: "",
    };
  });

  let dealerIdx = -1;
  if (manualDealerId) {
    dealerIdx = evaluated.findIndex((p) => p.playerId === manualDealerId);
  }
  if (dealerIdx === -1) {
    dealerIdx = 0;
    for (let i = 1; i < evaluated.length; i++) {
      if (compareDealerPriority(evaluated[i].rawDamage, evaluated[dealerIdx].rawDamage) > 0) {
        dealerIdx = i;
      }
    }
  }
  evaluated[dealerIdx].isDealer = true;
  const dealer = evaluated[dealerIdx];

  const matchups = [];
  let dealerNet = 0;

  for (let i = 0; i < evaluated.length; i++) {
    if (i === dealerIdx) continue;
    const ch = evaluated[i];
    let challengerWins = false;
    let reason = "";

    if (dealer.isUnderFive) {
      challengerWins = true;
      reason = "擂主不足五位 · 通赔";
    } else if (ch.level > dealer.level) {
      challengerWins = true;
      reason = `${ch.shortLabel} 胜 ${dealer.shortLabel}`;
    } else if (ch.level === dealer.level) {
      challengerWins = false;
      reason = `同${dealer.shortLabel} · 擂主胜`;
    } else {
      challengerWins = false;
      reason = `${dealer.shortLabel} 胜 ${ch.shortLabel}`;
    }

    const winnerMult = challengerWins ? ch.multiplier : dealer.multiplier;
    const pts = baseScore * winnerMult;

    if (challengerWins) {
      ch.vsDealer = "win";
      ch.delta = pts;
      ch.note = reason;
      dealerNet -= pts;
      matchups.push({
        fromId: dealer.playerId,
        fromName: dealer.name,
        toId: ch.playerId,
        toName: ch.name,
        points: pts,
        multiplier: winnerMult,
        reason,
      });
    } else {
      ch.vsDealer = "lose";
      ch.delta = -pts;
      ch.note = reason;
      dealerNet += pts;
      matchups.push({
        fromId: ch.playerId,
        fromName: ch.name,
        toId: dealer.playerId,
        toName: dealer.name,
        points: pts,
        multiplier: winnerMult,
        reason,
      });
    }
  }

  if (dealerCapEnabled && dealerNet < -dealerCapValue) {
    const winners = evaluated.filter((p) => !p.isDealer && p.delta > 0);
    const totalWin = winners.reduce((s, p) => s + p.delta, 0);
    const losersSum = evaluated
      .filter((p) => !p.isDealer && p.delta < 0)
      .reduce((s, p) => s + (-p.delta), 0);
    const allowedWinPool = dealerCapValue + losersSum;

    if (totalWin > allowedWinPool && winners.length > 0) {
      let distributed = 0;
      const ratio = allowedWinPool / totalWin;
      winners.forEach((w, idx) => {
        const scaled =
          idx === winners.length - 1
            ? Math.max(0, allowedWinPool - distributed)
            : Math.round(w.delta * ratio);
        distributed += scaled;
        w.delta = scaled;
        w.note += "（封顶折算）";
      });
      dealerNet = -dealerCapValue;
      for (const m of matchups) {
        if (m.fromId === dealer.playerId) {
          const w = evaluated.find((p) => p.playerId === m.toId);
          if (w) m.points = w.delta;
        }
      }
    }
  }

  dealer.delta = dealerNet;
  dealer.note = dealer.isUnderFive
    ? "四位通赔"
    : dealerNet > 0
      ? `擂主 +${dealerNet}`
      : dealerNet < 0
        ? `擂主 ${dealerNet}`
        : "擂主平";

  return {
    baseScore,
    dealerId: dealer.playerId,
    dealerName: dealer.name,
    dealerAllLose: dealer.isUnderFive,
    players: evaluated,
    matchups,
  };
}

export function computeMinimalTransfers(totalsByPlayer) {
  const debtors = [];
  const creditors = [];
  for (const p of totalsByPlayer) {
    if (p.totalScore < 0) debtors.push({ id: p.playerId, name: p.name, amt: -p.totalScore });
    else if (p.totalScore > 0) creditors.push({ id: p.playerId, name: p.name, amt: p.totalScore });
  }
  debtors.sort((a, b) => b.amt - a.amt);
  creditors.sort((a, b) => b.amt - a.amt);

  const transfers = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const d = debtors[i];
    const c = creditors[j];
    const amt = Math.min(d.amt, c.amt);
    if (amt > 0) {
      transfers.push({ fromId: d.id, fromName: d.name, toId: c.id, toName: c.name, points: amt });
    }
    d.amt -= amt;
    c.amt -= amt;
    if (d.amt === 0) i++;
    if (c.amt === 0) j++;
  }
  return transfers;
}

// ============================================================================
// 统计汇总
// ============================================================================

function initPlayerStat(playerId, name) {
  return {
    playerId,
    name,
    totalScore: 0,
    roundsPlayed: 0,
    winRounds: 0,
    niuniuCount: 0,
    highNiuCount: 0,
    dealerCount: 0,
    dealerPositiveCount: 0,
    totalDamage: 0,
    maxDamage: 0,
    underFiveCount: 0,
  };
}

function accumulateRound(map, round) {
  for (const p of round.players) {
    const key = p.playerId;
    if (!map.has(key)) map.set(key, initPlayerStat(key, p.name));
    const st = map.get(key);
    st.name = p.name;
    st.totalScore += p.delta;
    st.roundsPlayed += 1;
    if (p.delta > 0) st.winRounds += 1;
    if (p.level === 10) st.niuniuCount += 1;
    if (p.level >= 7) st.highNiuCount += 1;
    if (p.isDealer) {
      st.dealerCount += 1;
      if (p.delta > 0) st.dealerPositiveCount += 1;
    }
    st.totalDamage += p.rawDamage;
    if (p.rawDamage > st.maxDamage) st.maxDamage = p.rawDamage;
    if (p.isUnderFive) st.underFiveCount += 1;
  }
}

export function buildRoomStats(room) {
  const map = new Map();
  for (const m of room.members || []) {
    map.set(m.userId, initPlayerStat(m.userId, m.nickname));
  }
  for (const r of room.rounds || []) {
    accumulateRound(map, r);
  }
  const leaderboard = Array.from(map.values()).map((st) => ({
    ...st,
    avatarUrl: getUserAvatarUrl(st.playerId),
  })).sort(
    (a, b) => b.totalScore - a.totalScore || b.niuniuCount - a.niuniuCount || b.totalDamage - a.totalDamage
  );
  const transfers = computeMinimalTransfers(leaderboard);
  return { leaderboard, transfers };
}

export function buildGlobalStats(currentStore) {
  const map = new Map();
  for (const u of Object.values(currentStore.users || {})) {
    map.set(u.id, initPlayerStat(u.id, u.nickname));
  }
  const allRounds = [];
  for (const room of Object.values(currentStore.rooms || {})) {
    for (const r of room.rounds || []) {
      accumulateRound(map, r);
      allRounds.push({ ...r, roomId: room.id, roomName: room.name });
    }
  }
  for (const r of currentStore.archivedRounds || []) {
    accumulateRound(map, r);
    allRounds.push(r);
  }

  const leaderboard = Array.from(map.values())
    .filter((st) => st.roundsPlayed > 0)
    .map((st) => ({
      ...st,
      avatarUrl: getUserAvatarUrl(st.playerId),
      avgDamage: st.roundsPlayed ? Math.round(st.totalDamage / st.roundsPlayed) : 0,
      winRate: st.roundsPlayed ? Math.round((st.winRounds / st.roundsPlayed) * 100) : 0,
    }))
    .sort((a, b) => b.totalScore - a.totalScore || b.niuniuCount - a.niuniuCount || b.maxDamage - a.maxDamage);

  allRounds.sort((a, b) => b.createdAt - a.createdAt);

  return {
    totalUsers: Object.keys(currentStore.users || {}).length,
    totalRounds: allRounds.length,
    leaderboard,
    recentRounds: allRounds.slice(0, 20),
  };
}

// ============================================================================
// 持久化存储 + SSE 实时广播
// ============================================================================

function loadStore() {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const data = JSON.parse(fs.readFileSync(STORE_PATH, "utf-8"));
      return {
        users: data.users || {},
        sessions: data.sessions || {},
        rooms: data.rooms || {},
        archivedRounds: data.archivedRounds || [],
        guestbook: data.guestbook || [],
      };
    }
  } catch (e) {
    console.error("[store] load failed:", e);
  }
  return { users: {}, sessions: {}, rooms: {}, archivedRounds: [], guestbook: [] };
}

let store = loadStore();

let saveTimer = null;
function flushStoreNow() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const tmp = STORE_PATH + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(store), "utf-8");
  fs.renameSync(tmp, STORE_PATH);
}

function saveStore(immediate = true) {
  if (immediate) {
    flushStoreNow();
    return;
  }
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      flushStoreNow();
    } catch (e) {
      console.error("[store] deferred save failed:", e);
    }
  }, 300);
  saveTimer.unref?.();
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    try { flushStoreNow(); } catch {}
    process.exit(0);
  });
}

const sseClients = new Map();

function getOnlineUserIds(roomId) {
  const set = sseClients.get(roomId);
  if (!set) return [];
  const ids = new Set();
  for (const item of set) ids.add(item.userId);
  return Array.from(ids);
}

function getOnlineCount(roomId) {
  return getOnlineUserIds(roomId).length;
}

function serializeRoomForClient(room, viewerUserId = "") {
  const { leaderboard, transfers } = buildRoomStats(room);
  const onlineUserIds = getOnlineUserIds(room.id);
  return {
    id: room.id,
    name: room.name,
    ownerId: room.ownerId,
    ownerName: room.ownerName,
    isOwner: Boolean(viewerUserId && viewerUserId === room.ownerId),
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
    baseScore: room.baseScore,
    dealerCapEnabled: room.dealerCapEnabled,
    dealerCapValue: room.dealerCapValue,
    members: (room.members || []).map((m) => ({
      ...m,
      nickname: store.users[m.userId]?.nickname || m.nickname,
      avatarUrl: getUserAvatarUrl(m.userId),
    })),
    onlineUserIds,
    onlineCount: onlineUserIds.length,
    activeRound: room.activeRound || null,
    rounds: room.rounds || [],
    chat: (room.chat || []).slice(-80).map((m) => ({
      ...m,
      nickname: store.users[m.userId]?.nickname || m.nickname,
      avatarUrl: m.userId ? getUserAvatarUrl(m.userId) : "",
    })),
    leaderboard,
    transfers,
    visionEnabled: Boolean(ZHIPU_API_KEY),
  };
}

function broadcastRoom(roomId, eventType = "room-update", extra = {}) {
  const room = store.rooms[roomId];
  const clients = sseClients.get(roomId);
  if (!room || !clients || clients.size === 0) return;
  for (const item of clients) {
    try {
      const payload = JSON.stringify({
        type: eventType,
        room: serializeRoomForClient(room, item.userId),
        ...extra,
      });
      item.res.write(`event: ${eventType}\ndata: ${payload}\n\n`);
    } catch {
      clients.delete(item);
    }
  }
}

function pushSystemChat(room, text) {
  if (!room || !text) return;
  if (!Array.isArray(room.chat)) room.chat = [];
  const message = {
    id: "sys_" + crypto.randomBytes(4).toString("hex"),
    system: true,
    text,
    createdAt: Date.now(),
  };
  room.chat.push(message);
  if (room.chat.length > 100) room.chat = room.chat.slice(-100);
  saveStore(false);
  broadcastRoom(room.id, "room-chat", { message });
}

setInterval(() => {
  for (const clients of sseClients.values()) {
    for (const item of clients) {
      try {
        item.res.write(": ping\n\n");
      } catch {
        clients.delete(item);
      }
    }
  }
}, 20000).unref();

const EMPTY_ROOM_TTL_MS = 60 * 60 * 1000; // 房间无人超过 1 小时自动解散
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 登录会话 30 天自动过期

function cleanupExpiredSessions() {
  const now = Date.now();
  let changed = false;
  for (const [tk, sess] of Object.entries(store.sessions || {})) {
    if (!sess || !sess.userId || !store.users[sess.userId] || now - (sess.createdAt || 0) > SESSION_TTL_MS) {
      delete store.sessions[tk];
      changed = true;
    }
  }
  return changed;
}

function cleanupEmptyRooms() {
  const now = Date.now();
  let changed = cleanupExpiredSessions();
  for (const [roomId, room] of Object.entries(store.rooms)) {
    if (getOnlineCount(roomId) > 0) {
      if (room.emptySince) {
        room.emptySince = null;
        changed = true;
      }
      continue;
    }
    if (!room.emptySince) {
      room.emptySince = room.updatedAt || room.createdAt || now;
      changed = true;
    }
    if (now - room.emptySince >= EMPTY_ROOM_TTL_MS) {
      if (room.rounds && room.rounds.length > 0) {
        store.archivedRounds.push(...room.rounds);
      }
      console.log(`[niulai-svc] auto-dissolved empty room ${roomId} (${room.name})`);
      delete store.rooms[roomId];
      changed = true;
    }
  }
  if (changed) saveStore();
}

cleanupEmptyRooms();
setInterval(cleanupEmptyRooms, 60000).unref();

// ============================================================================
// 战绩截图识别（仅匹配已注册账号）
// ============================================================================

async function scanScoreboardWithZhipu(imageDataUrl, activeEntries, allUsers) {
  if (!ZHIPU_API_KEY) {
    throw new Error("未配置识图服务");
  }
  const entryNames = (activeEntries || []).map((e) => e.name).filter(Boolean);
  const extraNames = Object.values(allUsers || {})
    .map((u) => u.nickname)
    .filter((n) => n && !entryNames.includes(n));

  const hintLines = [];
  if (entryNames.length) {
    hintLines.push("【本局玩家标准昵称（必须优先对应）】");
    entryNames.forEach((n) => hintLines.push(`- ${n}`));
  }
  if (extraNames.length) {
    hintLines.push("【其他已注册玩家昵称】");
    extraNames.slice(0, 15).forEach((n) => hintLines.push(`- ${n}`));
  }

  const prompt = `你正在识别一张《英雄联盟》国服「海克斯大乱斗」结算面板的屏幕截图或手机实拍照片。
请逐行从上到下提取我方队伍（包含下方标准昵称的那一队，最多 5 行）中每一行的「玩家昵称」和「对英雄伤害」，做到严格同行点对点一一对应，绝不串行、绝不抓错列。

${hintLines.join("\n")}

【关键视觉定位规则（非常重要，必须严格遵守）】
1. 左侧玩家昵称位置：每行最左侧是“等级数字 + 英雄头像 + 上下两行文字”。
   - 上方较亮（白色或金黄色粗体）的一行是「玩家游戏昵称」；
   - 下方暗灰色小字是英雄名（如暗黑元首、解脱者、扭曲树精、岩雀、刀锋之影），严禁把英雄名当成玩家昵称！
2. 右侧伤害列位置（切勿与最右金币列混淆！）：每行右侧有两列带千位逗号的 5-6 位数字：
   - 目标「伤害列」是【倒数第二列】：列头为 < 剑图标 >，每个伤害数字【正下方有一条青色或黄色横向进度条】，下方没有任何文字（例如 34,435、35,666、59,986、95,983、80,678）。只提取这一列作为 damage！
   - 严禁提取【最右一列】金币列：列头为 < 金币图标 >，数字正下方写着“xxx / 分钟”（如 997 / 分钟）。绝对不要提取那一列！
3. 严格水平同行对齐：从第 1 行到第 5 行逐行沿水平线核对，第 1 行左侧昵称必须绑定第 1 行伤害，第 2 行绑定第 2 行……即使照片有轻微倾斜，也要沿每一行的横线精确对应，严禁跨行错位。
4. 昵称纠错：若图片中某行昵称因屏拍反光/模糊有 1-2 个形近错字（或带 #后缀），且能对应到上方【标准昵称】列表中的某一位，请在 name 中填入上方对应的标准昵称，并在 rawName 中保留图片原字。
5. 伤害数字精度：damage 必须为去除逗号后的纯整数，尤其是最后五位和个位尾数必须逐位核清，绝不臆造。

严格只输出纯 JSON（不要输出任何 Markdown 代码块或多余文字）：
{
  "players": [
    { "row": 1, "rawName": "图片原字", "name": "对应标准昵称", "damage": 34435 }
  ]
}`;

  // 优先使用带深度视觉推理的免费模型 glm-4.1v-thinking-flash（对网吧屏拍、横行对齐、防误抓金币列更准），失败时自动回退 glm-4v-flash
  const models = ["glm-4.1v-thinking-flash", "glm-4v-flash"];
  let lastErr = null;

  for (const model of models) {
    try {
      const resp = await fetch("https://open.bigmodel.cn/api/paas/v4/chat/completions", {
        method: "POST",
        signal: AbortSignal.timeout(25000),
        headers: {
          Authorization: `Bearer ${ZHIPU_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          temperature: 0.05,
          max_tokens: 2048,
          messages: [
            {
              role: "user",
              content: [
                { type: "image_url", image_url: { url: imageDataUrl } },
                { type: "text", text: prompt },
              ],
            },
          ],
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`识图接口异常 (${resp.status}): ${errText.slice(0, 120)}`);
      }
      const data = await resp.json();
      let text = data?.choices?.[0]?.message?.content || "";
      text = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
      const m = text.match(/\{[\s\S]*\}/);
      if (!m) throw new Error("识图返回格式异常");
      const parsed = JSON.parse(m[0]);
      if (!Array.isArray(parsed.players)) throw new Error("缺少玩家数据");
      return {
        model,
        players: parsed.players
          .map((p, idx) => ({
            row: Number(p.row) || idx + 1,
            name: String(p.name || p.rawName || "").trim(),
            rawName: String(p.rawName || p.name || "").trim(),
            damage: Math.max(0, parseInt(String(p.damage ?? "").replace(/[^\d]/g, ""), 10) || 0),
          }))
          .filter((p) => p.damage > 0)
          .slice(0, 10),
      };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("识图失败");
}

function normalizeName(s) {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/#.*$/, "")
    .replace(/[\s_\-·.,，。'"`~!?！？()（）【】\[\]]+/g, "");
}

function charOverlapScore(a, b) {
  if (!a || !b) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let common = 0;
  for (const ch of setA) if (setB.has(ch)) common++;
  return (2 * common) / (setA.size + setB.size);
}

function levenshteinSim(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => i);
  for (let j = 1; j <= n; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= m; i++) {
      const tmp = dp[i];
      dp[i] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[i], dp[i - 1]);
      prev = tmp;
    }
  }
  return 1 - dp[m] / Math.max(m, n);
}

function nameSimilarity(sp, entryName) {
  const eNorm = normalizeName(entryName);
  if (!eNorm) return 0;
  const cands = [normalizeName(sp.name), normalizeName(sp.rawName)].filter(Boolean);
  let best = 0;
  for (const s of cands) {
    if (s === eNorm) return 1.0;
    if (s.length >= 2 && eNorm.length >= 2 && (eNorm.includes(s) || s.includes(eNorm))) {
      best = Math.max(best, 0.92);
      continue;
    }
    const overlap = charOverlapScore(s, eNorm);
    const lev = levenshteinSim(s, eNorm);
    best = Math.max(best, overlap * 0.55 + lev * 0.45);
  }
  return best;
}

// 严格点对点匹配：绝不按顺序盲填，宁可留空提示核对，也绝不张冠李戴
function applyScannedPlayersToActiveRound(activeRound, scannedPlayers, uploaderName) {
  const entries = activeRound.entries;
  const usedEntries = new Set();
  const matchedSpIndices = new Set();
  let matchedCount = 0;

  const assign = (target, sp) => {
    usedEntries.add(target.playerId);
    target.damage = sp.damage;
    target.source = "scan";
    target.updatedBy = uploaderName;
    matchedCount++;
  };

  // Pass 1: 精确规范化匹配（满分 1.0）
  scannedPlayers.forEach((sp, idx) => {
    const target = entries.find((e) => !usedEntries.has(e.playerId) && nameSimilarity(sp, e.name) === 1.0);
    if (target) {
      matchedSpIndices.add(idx);
      assign(target, sp);
    }
  });

  // Pass 2: 全局最高相似度双向一对一匹配（容忍屏拍 1-2 个形近错字或截断，门槛 >= 0.55）
  const pairs = [];
  scannedPlayers.forEach((sp, idx) => {
    if (matchedSpIndices.has(idx)) return;
    entries.forEach((e) => {
      if (usedEntries.has(e.playerId)) return;
      const score = nameSimilarity(sp, e.name);
      if (score >= 0.55) pairs.push({ idx, sp, entry: e, score });
    });
  });
  pairs.sort((a, b) => b.score - a.score);
  for (const p of pairs) {
    if (matchedSpIndices.has(p.idx) || usedEntries.has(p.entry.playerId)) continue;
    matchedSpIndices.add(p.idx);
    assign(p.entry, p.sp);
  }

  const unmatched = scannedPlayers
    .filter((_, idx) => !matchedSpIndices.has(idx))
    .map((sp) => ({ name: sp.rawName || sp.name, damage: sp.damage }));

  return { matched: matchedCount, unmatched };
}

// ============================================================================
// HTTP 工具函数、鉴权与路由（严格要求登录，无游客）
// ============================================================================

function hashSecretLegacy(s, salt = "niulai") {
  return crypto.createHash("sha256").update(`${salt}:${String(s || "")}`).digest("hex");
}

function hashSecret(s, salt = "niulai") {
  return "scrypt$" + crypto.scryptSync(String(s || ""), String(salt || "niulai"), 32).toString("hex");
}

function safeEqualHex(a, b) {
  const ba = Buffer.from(String(a || ""), "utf-8");
  const bb = Buffer.from(String(b || ""), "utf-8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function verifySecret(plain, salt, storedHash) {
  const h = String(storedHash || "");
  if (h.startsWith("scrypt$")) {
    return { ok: safeEqualHex(hashSecret(plain, salt), h), needsUpgrade: false };
  }
  const ok = safeEqualHex(hashSecretLegacy(plain, salt), h);
  return { ok, needsUpgrade: ok };
}

// 零依赖内存滑动窗口限流（防止暴力试密与刷智谱识图额度）
const rateBuckets = new Map();
function checkRateLimit(key, limit, windowMs) {
  const now = Date.now();
  let arr = rateBuckets.get(key);
  if (!arr) {
    arr = [];
    rateBuckets.set(key, arr);
  }
  while (arr.length && now - arr[0] > windowMs) arr.shift();
  if (arr.length >= limit) {
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - arr[0])) / 1000));
    return { ok: false, retryAfterSec };
  }
  arr.push(now);
  return { ok: true, retryAfterSec: 0 };
}
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of rateBuckets.entries()) {
    if (!arr.length || now - arr[arr.length - 1] > 24 * 60 * 60 * 1000) rateBuckets.delete(k);
  }
}, 10 * 60 * 1000).unref();

function getClientIp(req) {
  const xri = String(req.headers["x-real-ip"] || "").trim();
  if (xri) return xri;
  const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return xff || req.socket?.remoteAddress || "unknown";
}

// 短效一次性 SSE 票据（30 秒过期，避免长期登录 Token 暴露在 Nginx URL 日志中）
const sseTickets = new Map();
function issueSseTicket(userId, roomId) {
  const ticket = "st_" + crypto.randomBytes(18).toString("hex");
  sseTickets.set(ticket, { userId, roomId, expiresAt: Date.now() + 30 * 1000 });
  return ticket;
}
function consumeSseTicket(ticket, roomId) {
  const rec = sseTickets.get(ticket);
  if (!rec) return null;
  sseTickets.delete(ticket);
  if (Date.now() > rec.expiresAt || rec.roomId !== roomId) return null;
  return store.users[rec.userId] || null;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of sseTickets.entries()) {
    if (now > v.expiresAt) sseTickets.delete(k);
  }
}, 60 * 1000).unref();

function sendJSON(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readBody(req, maxBytes = 6 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error("图片过大"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf-8").trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("请求格式错误"));
      }
    });
    req.on("error", reject);
  });
}

function getAuthToken(req, u) {
  const auth = String(req.headers.authorization || "");
  if (auth.startsWith("Bearer ")) return auth.slice(7).trim();
  const q = u.searchParams.get("token");
  return q ? q.trim() : "";
}

function getAuthUser(req, u) {
  const token = getAuthToken(req, u);
  if (!token) return null;
  const sess = store.sessions[token];
  if (!sess) return null;
  if (Date.now() - (sess.createdAt || 0) > SESSION_TTL_MS) {
    delete store.sessions[token];
    saveStore(false);
    return null;
  }
  return store.users[sess.userId] || null;
}

function isRoomMember(room, userId) {
  return (room.members || []).some((m) => m.userId === userId);
}

function addRoomMember(room, user) {
  if (!room.members) room.members = [];
  if (!isRoomMember(room, user.id)) {
    room.members.push({
      userId: user.id,
      nickname: user.nickname,
      joinedAt: Date.now(),
    });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    let pathname = u.pathname;
    if (pathname.startsWith("/niulai/svc")) {
      pathname = pathname.slice("/niulai/svc".length) || "/";
    }

    // 静态头像只读接口（30 天强缓存，单张 2–5 KB，几乎零带宽消耗）
    const mAvatarGet = req.method === "GET" && pathname.match(/^\/avatars\/([a-zA-Z0-9_-]+)$/);
    if (mAvatarGet) {
      const uid = mAvatarGet[1];
      const uObj = store.users[uid];
      if (!uObj || !uObj.avatarVer) {
        res.writeHead(404);
        return res.end();
      }
      const ext = uObj.avatarExt === "jpg" ? "jpg" : "webp";
      const fp = path.join(AVATAR_DIR, `${uid}.${ext}`);
      if (!fs.existsSync(fp)) {
        res.writeHead(404);
        return res.end();
      }
      const buf = fs.readFileSync(fp);
      res.writeHead(200, {
        "Content-Type": ext === "jpg" ? "image/jpeg" : "image/webp",
        "Content-Length": buf.length,
        "Cache-Control": "public, max-age=2592000, immutable",
      });
      return res.end(buf);
    }

    if (req.method === "GET" && pathname === "/health") {
      return sendJSON(res, 200, {
        ok: true,
        users: Object.keys(store.users).length,
        rooms: Object.keys(store.rooms).length,
        visionEnabled: Boolean(ZHIPU_API_KEY),
      });
    }

    // 账号注册 / 登录
    if (req.method === "POST" && pathname === "/auth/register") {
      const rl = checkRateLimit(`reg:${getClientIp(req)}`, 10, 5 * 60 * 1000);
      if (!rl.ok) return sendJSON(res, 429, { error: `操作过于频繁，请 ${rl.retryAfterSec} 秒后再试` });
      const body = await readBody(req);
      const nickname = String(body.nickname || "").trim();
      const password = String(body.password || "").trim();
      if (nickname.length < 1 || nickname.length > 24) {
        return sendJSON(res, 400, { error: "昵称长度需为 1–24 位" });
      }
      if (password.length < 4 || password.length > 32) {
        return sendJSON(res, 400, { error: "密码长度需为 4–32 位" });
      }
      const nicknameKey = nickname.toLowerCase();
      const exists = Object.values(store.users).find((x) => x.nicknameKey === nicknameKey);
      if (exists) {
        return sendJSON(res, 409, { error: "昵称已注册，请直接登录" });
      }
      const id = "u_" + crypto.randomBytes(5).toString("hex");
      const salt = crypto.randomBytes(8).toString("hex");
      const user = {
        id,
        nickname,
        nicknameKey,
        salt,
        passHash: hashSecret(password, salt),
        createdAt: Date.now(),
      };
      store.users[id] = user;
      const token = crypto.randomBytes(24).toString("hex");
      store.sessions[token] = { userId: id, createdAt: Date.now() };
      saveStore();
      return sendJSON(res, 200, {
        token,
        user: serializeUserBasic(user),
      });
    }

    if (req.method === "POST" && pathname === "/auth/login") {
      const rl = checkRateLimit(`login:${getClientIp(req)}`, 15, 5 * 60 * 1000);
      if (!rl.ok) return sendJSON(res, 429, { error: `尝试次数过多，请 ${rl.retryAfterSec} 秒后再试` });
      const body = await readBody(req);
      const nickname = String(body.nickname || "").trim();
      const password = String(body.password || "").trim();
      const nicknameKey = nickname.toLowerCase();
      const user = Object.values(store.users).find((x) => x.nicknameKey === nicknameKey);
      const v = user ? verifySecret(password, user.salt, user.passHash) : { ok: false, needsUpgrade: false };
      if (!user || !v.ok) {
        return sendJSON(res, 401, { error: "昵称或密码错误" });
      }
      if (v.needsUpgrade) {
        user.passHash = hashSecret(password, user.salt);
      }
      const token = crypto.randomBytes(24).toString("hex");
      store.sessions[token] = { userId: user.id, createdAt: Date.now() };
      saveStore();
      return sendJSON(res, 200, {
        token,
        user: serializeUserBasic(user),
      });
    }

    if (req.method === "GET" && pathname === "/auth/me") {
      const user = getAuthUser(req, u);
      if (!user) return sendJSON(res, 401, { error: "请先登录" });
      return sendJSON(res, 200, { user: serializeUserBasic(user) });
    }

    if (req.method === "POST" && pathname === "/auth/logout") {
      const token = getAuthToken(req, u);
      if (token && store.sessions[token]) {
        delete store.sessions[token];
        saveStore();
      }
      return sendJSON(res, 200, { ok: true });
    }

    if (req.method === "POST" && pathname === "/auth/profile") {
      const token = getAuthToken(req, u);
      const user = getAuthUser(req, u);
      if (!user) return sendJSON(res, 401, { error: "请先登录" });
      const body = await readBody(req);
      let changedNickname = false;
      let changedPassword = false;

      if (body.nickname !== undefined) {
        const nextNick = String(body.nickname || "").trim();
        if (nextNick.length < 1 || nextNick.length > 24) {
          return sendJSON(res, 400, { error: "昵称长度需为 1–24 位" });
        }
        const nextKey = nextNick.toLowerCase();
        const conflict = Object.values(store.users).find(
          (x) => x.id !== user.id && x.nicknameKey === nextKey
        );
        if (conflict) {
          return sendJSON(res, 409, { error: "该昵称已被占用" });
        }
        if (nextNick !== user.nickname) {
          user.nickname = nextNick;
          user.nicknameKey = nextKey;
          changedNickname = true;

          // 同步更新所有房间成员、房主名、进行中对局与历史战绩中的显示名
          const touchedRooms = [];
          for (const room of Object.values(store.rooms)) {
            let dirty = false;
            if (room.ownerId === user.id) { room.ownerName = nextNick; dirty = true; }
            for (const m of room.members || []) {
              if (m.userId === user.id) { m.nickname = nextNick; dirty = true; }
            }
            if (room.activeRound) {
              if (room.activeRound.startedBy === user.id) room.activeRound.startedByName = nextNick;
              for (const e of room.activeRound.entries || []) {
                if (e.playerId === user.id) { e.name = nextNick; dirty = true; }
              }
            }
            for (const rd of room.rounds || []) {
              if (rd.dealerId === user.id) rd.dealerName = nextNick;
              for (const p of rd.players || []) {
                if (p.playerId === user.id) { p.name = nextNick; dirty = true; }
              }
              for (const mu of rd.matchups || []) {
                if (mu.fromId === user.id) mu.fromName = nextNick;
                if (mu.toId === user.id) mu.toName = nextNick;
              }
            }
            if (dirty) touchedRooms.push(room.id);
          }
          for (const rd of store.archivedRounds || []) {
            if (rd.dealerId === user.id) rd.dealerName = nextNick;
            for (const p of rd.players || []) {
              if (p.playerId === user.id) p.name = nextNick;
            }
          }
          saveStore();
          for (const rid of touchedRooms) broadcastRoom(rid, "room-update");
        }
      }

      if (body.newPassword !== undefined && String(body.newPassword).length > 0) {
        const curPass = String(body.currentPassword || "").trim();
        const newPass = String(body.newPassword || "").trim();
        if (!verifySecret(curPass, user.salt, user.passHash).ok) {
          return sendJSON(res, 403, { error: "原密码不正确" });
        }
        if (newPass.length < 4 || newPass.length > 32) {
          return sendJSON(res, 400, { error: "新密码长度需为 4–32 位" });
        }
        const newSalt = crypto.randomBytes(8).toString("hex");
        user.salt = newSalt;
        user.passHash = hashSecret(newPass, newSalt);
        changedPassword = true;
        // 清理该账号的其他旧会话，保留当前登录态
        for (const [tk, sess] of Object.entries(store.sessions)) {
          if (sess.userId === user.id && tk !== token) {
            delete store.sessions[tk];
          }
        }
      }

      if (!changedNickname && !changedPassword && body.nickname === undefined) {
        return sendJSON(res, 400, { error: "没有需要修改的内容" });
      }
      saveStore();
      return sendJSON(res, 200, {
        user: serializeUserBasic(user),
        changedNickname,
        changedPassword,
      });
    }

    // 头像上传（前端压至 96x96 WebP/JPEG，后端硬限 <= 24 KB，独立存盘不膨胀 store.json）
    if (req.method === "POST" && pathname === "/auth/avatar") {
      const user = getAuthUser(req, u);
      if (!user) return sendJSON(res, 401, { error: "请先登录" });
      const rl = checkRateLimit(`avatar:${user.id}`, 6, 60 * 1000);
      if (!rl.ok) return sendJSON(res, 429, { error: `更换过于频繁，请 ${rl.retryAfterSec} 秒后再试` });
      const body = await readBody(req, 64 * 1024);
      const dataUrl = String(body.image || "");
      const m = dataUrl.match(/^data:image\/(webp|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/);
      if (!m) return sendJSON(res, 400, { error: "头像格式仅支持 WebP 或 JPEG" });
      const ext = m[1] === "webp" ? "webp" : "jpg";
      const buf = Buffer.from(m[2], "base64");
      if (buf.length < 64 || buf.length > 24 * 1024) {
        return sendJSON(res, 400, { error: "压缩后头像超过 24 KB 限制，请重新选择图片" });
      }
      // 清理旧格式文件避免残留
      for (const oldExt of ["webp", "jpg"]) {
        const oldPath = path.join(AVATAR_DIR, `${user.id}.${oldExt}`);
        if (oldExt !== ext && fs.existsSync(oldPath)) {
          try { fs.unlinkSync(oldPath); } catch {}
        }
      }
      const tmp = path.join(AVATAR_DIR, `${user.id}.${ext}.tmp`);
      const dst = path.join(AVATAR_DIR, `${user.id}.${ext}`);
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, dst);
      user.avatarExt = ext;
      user.avatarVer = Date.now();
      saveStore(true);
      for (const room of Object.values(store.rooms)) {
        if (isRoomMember(room, user.id)) broadcastRoom(room.id, "room-update");
      }
      return sendJSON(res, 200, { ok: true, bytes: buf.length, user: serializeUserBasic(user) });
    }

    if (req.method === "DELETE" && pathname === "/auth/avatar") {
      const user = getAuthUser(req, u);
      if (!user) return sendJSON(res, 401, { error: "请先登录" });
      for (const ext of ["webp", "jpg"]) {
        const fp = path.join(AVATAR_DIR, `${user.id}.${ext}`);
        if (fs.existsSync(fp)) { try { fs.unlinkSync(fp); } catch {} }
      }
      user.avatarVer = 0;
      delete user.avatarExt;
      saveStore(true);
      for (const room of Object.values(store.rooms)) {
        if (isRoomMember(room, user.id)) broadcastRoom(room.id, "room-update");
      }
      return sendJSON(res, 200, { ok: true, user: serializeUserBasic(user) });
    }

    // SSE 流支持一次性 ticket 鉴权（避免长期 Token 暴露在 URL 日志中），同时兼容旧版 token
    const mSseEarly = req.method === "GET" && pathname.match(/^\/rooms\/([a-zA-Z0-9_-]+)\/stream$/);
    let sseTicketUser = null;
    if (mSseEarly) {
      const tk = u.searchParams.get("ticket");
      if (tk) sseTicketUser = consumeSseTicket(tk.trim(), mSseEarly[1]);
    }

    // 以下接口严格要求已登录
    const user = sseTicketUser || getAuthUser(req, u);
    if (!user) {
      return sendJSON(res, 401, { error: "请先登录" });
    }

    const mUserStats = req.method === "GET" && pathname.match(/^\/users\/([a-zA-Z0-9_-]+)\/stats$/);
    if (mUserStats) {
      const target = store.users[mUserStats[1]];
      if (!target) return sendJSON(res, 404, { error: "玩家不存在" });
      const st = initPlayerStat(target.id, target.nickname);
      const map = new Map([[target.id, st]]);
      const myRounds = [];
      const collect = (r, roomName) => {
        const me = (r.players || []).find((p) => p.playerId === target.id);
        if (!me) return;
        accumulateRound(map, { players: [me] });
        myRounds.push({
          id: r.id,
          seq: r.seq,
          roomName: roomName || r.roomName || "海斗房",
          createdAt: r.createdAt,
          dealerName: r.dealerName,
          dealerAllLose: Boolean(r.dealerAllLose),
          isDealer: me.isDealer,
          rawDamage: me.rawDamage,
          shortLabel: me.shortLabel,
          level: me.level,
          delta: me.delta,
          note: me.note || "",
        });
      };
      for (const room of Object.values(store.rooms || {})) {
        for (const r of room.rounds || []) collect(r, room.name);
      }
      for (const r of store.archivedRounds || []) collect(r, r.roomName);
      myRounds.sort((a, b) => b.createdAt - a.createdAt);
      return sendJSON(res, 200, {
        user: { ...serializeUserBasic(target), createdAt: target.createdAt },
        stats: {
          ...st,
          avgDamage: st.roundsPlayed ? Math.round(st.totalDamage / st.roundsPlayed) : 0,
          winRate: st.roundsPlayed ? Math.round((st.winRounds / st.roundsPlayed) * 100) : 0,
          dealerWinRate: st.dealerCount ? Math.round((st.dealerPositiveCount / st.dealerCount) * 100) : 0,
        },
        recentRounds: myRounds.slice(0, 20),
      });
    }

    if (req.method === "GET" && pathname === "/users") {
      const users = Object.values(store.users)
        .map((x) => serializeUserBasic(x))
        .sort((a, b) => a.nickname.localeCompare(b.nickname, "zh-CN"));
      return sendJSON(res, 200, { users });
    }

    if (req.method === "GET" && pathname === "/leaderboard") {
      return sendJSON(res, 200, buildGlobalStats(store));
    }

    const serializeGuestbook = () =>
      (store.guestbook || [])
        .slice(-60)
        .reverse()
        .map((m) => ({
          ...m,
          nickname: store.users[m.userId]?.nickname || m.nickname,
          avatarUrl: getUserAvatarUrl(m.userId),
        }));

    if (req.method === "GET" && pathname === "/guestbook") {
      return sendJSON(res, 200, { messages: serializeGuestbook() });
    }

    if (req.method === "POST" && pathname === "/guestbook") {
      const rl = checkRateLimit(`gb:${user.id}`, 10, 60 * 1000);
      if (!rl.ok) return sendJSON(res, 429, { error: `发言太快了，请 ${rl.retryAfterSec} 秒后再试` });
      const body = await readBody(req);
      const text = String(body.text || "").trim().slice(0, 200);
      if (!text) return sendJSON(res, 400, { error: "请输入留言内容" });
      if (!Array.isArray(store.guestbook)) store.guestbook = [];
      const message = {
        id: "gb_" + crypto.randomBytes(4).toString("hex"),
        userId: user.id,
        nickname: user.nickname,
        text,
        createdAt: Date.now(),
      };
      store.guestbook.push(message);
      if (store.guestbook.length > 120) store.guestbook = store.guestbook.slice(-120);
      saveStore();
      return sendJSON(res, 200, { ok: true, message, messages: serializeGuestbook() });
    }

    const mGbDel = req.method === "DELETE" && pathname.match(/^\/guestbook\/([a-zA-Z0-9_-]+)$/);
    if (mGbDel) {
      const msgId = mGbDel[1];
      const idx = (store.guestbook || []).findIndex((m) => m.id === msgId);
      if (idx === -1) return sendJSON(res, 404, { error: "留言不存在" });
      if (store.guestbook[idx].userId !== user.id) {
        return sendJSON(res, 403, { error: "仅可删除自己的留言" });
      }
      store.guestbook.splice(idx, 1);
      saveStore();
      return sendJSON(res, 200, { ok: true, messages: serializeGuestbook() });
    }

    if (req.method === "GET" && pathname === "/rooms") {
      const list = Object.values(store.rooms)
        .map((r) => ({
          id: r.id,
          name: r.name,
          ownerName: r.ownerName || "",
          baseScore: r.baseScore,
          roundCount: (r.rounds || []).length,
          memberCount: (r.members || []).length,
          onlineCount: getOnlineCount(r.id),
          hasActiveRound: Boolean(r.activeRound),
          isMember: isRoomMember(r, user.id),
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        }))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 40);
      return sendJSON(res, 200, { rooms: list });
    }

    if (req.method === "POST" && pathname === "/rooms") {
      const body = await readBody(req);
      const name = String(body.name || "").trim() || `${user.nickname}的海斗房`;
      const password = String(body.password || "").trim();
      if (password.length < 2 || password.length > 24) {
        return sendJSON(res, 400, { error: "房间密码需为 2–24 位" });
      }
      const baseScore = Math.max(1, Math.min(100, Number(body.baseScore) || 5));
      const id = "rm_" + crypto.randomBytes(4).toString("hex");
      const now = Date.now();
      const room = {
        id,
        name: name.slice(0, 32),
        passHash: hashSecret(password),
        ownerId: user.id,
        ownerName: user.nickname,
        baseScore,
        dealerCapEnabled: Boolean(body.dealerCapEnabled),
        dealerCapValue: Math.max(baseScore, Number(body.dealerCapValue) || baseScore * 3),
        members: [{ userId: user.id, nickname: user.nickname, joinedAt: now }],
        activeRound: null,
        rounds: [],
        chat: [],
        emptySince: now,
        createdAt: now,
        updatedAt: now,
      };
      store.rooms[id] = room;
      saveStore();
      return sendJSON(res, 200, { room: serializeRoomForClient(room, user.id) });
    }

    const mRoom = pathname.match(/^\/rooms\/([a-zA-Z0-9_-]+)(?:\/(.*))?$/);
    if (!mRoom) {
      return sendJSON(res, 404, { error: "接口不存在" });
    }
    const roomId = mRoom[1];
    const subPath = mRoom[2] || "";
    const room = store.rooms[roomId];
    if (!room) {
      return sendJSON(res, 404, { error: "房间不存在" });
    }

    if (req.method === "POST" && subPath === "join") {
      const rl = checkRateLimit(`join:${getClientIp(req)}`, 15, 5 * 60 * 1000);
      if (!rl.ok) return sendJSON(res, 429, { error: `尝试过于频繁，请 ${rl.retryAfterSec} 秒后再试` });
      const body = await readBody(req);
      const already = isRoomMember(room, user.id);
      if (!already) {
        const pass = String(body.password || "").trim();
        const pv = verifySecret(pass, "niulai", room.passHash);
        if (!pv.ok) {
          return sendJSON(res, 403, { error: "密码错误" });
        }
        if (pv.needsUpgrade) room.passHash = hashSecret(pass);
        addRoomMember(room, user);
        if (room.activeRound && !room.activeRound.entries.some((e) => e.playerId === user.id)) {
          room.activeRound.entries.push({
            playerId: user.id,
            name: user.nickname,
            damage: 0,
            hero: "",
            source: "none",
            updatedBy: "",
          });
        }
        room.updatedAt = Date.now();
        saveStore();
        broadcastRoom(roomId, room.activeRound ? "active-round-update" : "room-update");
      }
      return sendJSON(res, 200, { room: serializeRoomForClient(room, user.id) });
    }

    if (!isRoomMember(room, user.id)) {
      return sendJSON(res, 403, { error: "请先加入房间" });
    }

    if (req.method === "POST" && subPath === "stream-ticket") {
      const ticket = issueSseTicket(user.id, roomId);
      return sendJSON(res, 200, { ticket });
    }

    if (req.method === "GET" && subPath === "stream") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      const wasOnline = getOnlineUserIds(roomId).includes(user.id);
      if (!sseClients.has(roomId)) sseClients.set(roomId, new Set());
      const clientItem = { res, userId: user.id };
      sseClients.get(roomId).add(clientItem);
      if (room.emptySince) {
        room.emptySince = null;
        saveStore(false);
      }
      if (!wasOnline) {
        pushSystemChat(room, `${user.nickname} 进入了房间`);
      }

      res.write(
        `event: init\ndata: ${JSON.stringify({
          type: "init",
          room: serializeRoomForClient(room, user.id),
        })}\n\n`
      );
      broadcastRoom(roomId, "presence");

      req.on("close", () => {
        const set = sseClients.get(roomId);
        if (set) {
          set.delete(clientItem);
          if (set.size === 0) sseClients.delete(roomId);
        }
        if (store.rooms[roomId]) {
          const stillOnline = getOnlineUserIds(roomId).includes(user.id);
          if (!stillOnline) {
            pushSystemChat(store.rooms[roomId], `${user.nickname} 离开了房间`);
          }
          if (getOnlineCount(roomId) === 0) {
            store.rooms[roomId].emptySince = Date.now();
            saveStore(false);
          }
        }
        broadcastRoom(roomId, "presence");
      });
      return;
    }

    // 开启新一局（严格仅限房主，仅带入已注册账号）
    if (req.method === "POST" && subPath === "active-round/start") {
      if (room.ownerId !== user.id) {
        return sendJSON(res, 403, { error: "仅房主可开启新局" });
      }
      if (room.activeRound) {
        return sendJSON(res, 409, { error: `第 ${room.activeRound.seq} 局进行中` });
      }
      const body = await readBody(req);
      const requestedIds = Array.isArray(body.playerIds) ? body.playerIds : [];
      const entries = [];
      const seen = new Set();

      for (const pid of requestedIds) {
        if (seen.has(pid)) continue;
        const uObj = store.users[pid];
        if (uObj) {
          seen.add(pid);
          entries.push({ playerId: pid, name: uObj.nickname, damage: 0, hero: "", source: "none", updatedBy: "" });
        }
      }
      if (entries.length === 0) {
        for (const m of room.members || []) {
          if (!seen.has(m.userId) && store.users[m.userId]) {
            seen.add(m.userId);
            entries.push({ playerId: m.userId, name: m.nickname, damage: 0, hero: "", source: "none", updatedBy: "" });
          }
        }
      }

      room.activeRound = {
        id: "ar_" + crypto.randomBytes(4).toString("hex"),
        seq: (room.rounds || []).length + 1,
        startedBy: user.id,
        startedByName: user.nickname,
        startedAt: Date.now(),
        manualDealerId: null,
        lastScanBy: "",
        lastScanAt: 0,
        entries,
      };
      room.updatedAt = Date.now();
      pushSystemChat(room, `房主 ${user.nickname} 开启了第 ${room.activeRound.seq} 局`);
      broadcastRoom(roomId, "active-round-update");
      return sendJSON(res, 200, { room: serializeRoomForClient(room, user.id) });
    }

    // 修改本局数据（严格仅限房主）
    if (req.method === "POST" && subPath === "active-round/entry") {
      if (room.ownerId !== user.id) {
        return sendJSON(res, 403, { error: "仅房主可修改本局伤害" });
      }
      if (!room.activeRound) {
        return sendJSON(res, 400, { error: "请先开启新局" });
      }
      const body = await readBody(req);
      const ar = room.activeRound;
      const action = String(body.action || "upsert");

      if (action === "setDealer") {
        ar.manualDealerId = body.manualDealerId ? String(body.manualDealerId) : null;
      } else if (action === "addPlayer") {
        const pid = String(body.playerId || "").trim();
        const uObj = store.users[pid];
        if (!uObj) {
          return sendJSON(res, 400, { error: "仅支持已注册账号加入，请先注册登录" });
        }
        if (!ar.entries.some((e) => e.playerId === uObj.id)) {
          ar.entries.push({ playerId: uObj.id, name: uObj.nickname, damage: 0, hero: "", source: "none", updatedBy: "" });
        }
      } else if (action === "removePlayer") {
        const pid = String(body.playerId || "");
        ar.entries = ar.entries.filter((e) => e.playerId !== pid);
        if (ar.manualDealerId === pid) ar.manualDealerId = null;
      } else {
        const pid = String(body.playerId || user.id);
        let entry = ar.entries.find((e) => e.playerId === pid);
        if (!entry && pid === user.id) {
          entry = { playerId: user.id, name: user.nickname, damage: 0, hero: "", source: "none", updatedBy: "" };
          ar.entries.push(entry);
        }
        if (!entry) return sendJSON(res, 404, { error: "玩家不在本局名单中" });
        if (body.damage !== undefined) {
          entry.damage = Math.max(0, parseInt(String(body.damage).replace(/[^\d]/g, ""), 10) || 0);
          entry.source = entry.damage > 0 ? "manual" : "none";
          entry.updatedBy = user.nickname;
        }
        if (body.hero !== undefined) {
          entry.hero = String(body.hero || "").trim().slice(0, 20);
        }
      }

      room.updatedAt = Date.now();
      saveStore();
      broadcastRoom(roomId, "active-round-update");
      return sendJSON(res, 200, { room: serializeRoomForClient(room, user.id) });
    }

    // 房主拍照/上传截图识图（严格仅限房主，带频率限制保护智谱 API 额度）
    if (req.method === "POST" && subPath === "active-round/scan") {
      if (room.ownerId !== user.id) {
        return sendJSON(res, 403, { error: "仅房主可识图导入伤害" });
      }
      if (!room.activeRound) {
        return sendJSON(res, 400, { error: "请先开启新局" });
      }
      const rlMin = checkRateLimit(`scan-m:${user.id}`, 6, 60 * 1000);
      if (!rlMin.ok) return sendJSON(res, 429, { error: `识图过于频繁，请 ${rlMin.retryAfterSec} 秒后再试` });
      const rlDay = checkRateLimit(`scan-d:${user.id}`, 40, 24 * 60 * 60 * 1000);
      if (!rlDay.ok) return sendJSON(res, 429, { error: "今日识图次数已达上限（40 次），请手动录入" });
      const body = await readBody(req, 6 * 1024 * 1024);
      const imageDataUrl = String(body.image || "");
      if (!imageDataUrl.startsWith("data:image/")) {
        return sendJSON(res, 400, { error: "无效图片" });
      }
      const scanned = await scanScoreboardWithZhipu(imageDataUrl, room.activeRound.entries, store.users);
      if (!scanned.players.length) {
        return sendJSON(res, 400, { error: "未识别到伤害数字" });
      }

      // 仅对当前本局名单中的玩家做严格点对点匹配，绝不乱塞他人伤害
      const { matched, unmatched } = applyScannedPlayersToActiveRound(room.activeRound, scanned.players, user.nickname);
      room.activeRound.lastScanBy = user.nickname;
      room.activeRound.lastScanAt = Date.now();
      room.updatedAt = Date.now();
      saveStore();
      broadcastRoom(roomId, "active-round-update");
      return sendJSON(res, 200, {
        matched,
        totalEntries: room.activeRound.entries.length,
        unmatchedCount: unmatched.length,
        unmatched,
        model: scanned.model,
        room: serializeRoomForClient(room, user.id),
      });
    }

    // 开牌结算（严格仅限房主）
    if (req.method === "POST" && subPath === "active-round/settle") {
      if (room.ownerId !== user.id) {
        return sendJSON(res, 403, { error: "仅房主可开牌结算" });
      }
      if (!room.activeRound) {
        return sendJSON(res, 400, { error: "当前无进行中对局" });
      }
      const ar = room.activeRound;
      const body = await readBody(req);
      const validEntries = ar.entries.filter((e) => Number(e.damage) > 0);
      if (validEntries.length < 2) {
        return sendJSON(res, 400, { error: "至少需要 2 人录入伤害" });
      }
      if (validEntries.length < ar.entries.length) {
        return sendJSON(res, 400, { error: "仍有玩家未录入伤害" });
      }

      const result = settleRound(validEntries, {
        baseScore: room.baseScore,
        dealerCapEnabled: room.dealerCapEnabled,
        dealerCapValue: room.dealerCapValue,
        manualDealerId: body.manualDealerId || ar.manualDealerId || null,
      });

      const round = {
        id: "r_" + crypto.randomBytes(4).toString("hex"),
        seq: ar.seq,
        roomId: room.id,
        roomName: room.name,
        settledBy: user.nickname,
        createdAt: Date.now(),
        ...result,
      };
      room.rounds.push(round);
      room.activeRound = null;
      room.updatedAt = Date.now();
      pushSystemChat(room, `第 ${round.seq} 局已开牌 · 擂主 ${round.dealerName}${round.dealerAllLose ? "（通赔）" : ""}`);
      broadcastRoom(roomId, "round-settled", { latestRound: round });
      return sendJSON(res, 200, { round, room: serializeRoomForClient(room, user.id) });
    }

    if (req.method === "DELETE" && subPath === "active-round") {
      if (room.ownerId !== user.id) return sendJSON(res, 403, { error: "仅房主可取消本局" });
      if (!room.activeRound) return sendJSON(res, 400, { error: "无进行中对局" });
      room.activeRound = null;
      room.updatedAt = Date.now();
      saveStore();
      broadcastRoom(roomId, "active-round-update");
      return sendJSON(res, 200, { room: serializeRoomForClient(room, user.id) });
    }

    if (req.method === "DELETE" && subPath === "rounds/last") {
      if (room.ownerId !== user.id) return sendJSON(res, 403, { error: "仅房主可撤销" });
      if (!room.rounds.length) return sendJSON(res, 400, { error: "无可撤销对局" });
      room.rounds.pop();
      room.updatedAt = Date.now();
      saveStore();
      broadcastRoom(roomId, "room-update");
      return sendJSON(res, 200, { room: serializeRoomForClient(room, user.id) });
    }

    if (req.method === "POST" && subPath === "chat") {
      const rl = checkRateLimit(`chat:${user.id}`, 20, 60 * 1000);
      if (!rl.ok) return sendJSON(res, 429, { error: `发言太快了，请 ${rl.retryAfterSec} 秒后再试` });
      const body = await readBody(req);
      const text = String(body.text || "").trim().slice(0, 200);
      if (!text) return sendJSON(res, 400, { error: "请输入聊天内容" });
      if (!Array.isArray(room.chat)) room.chat = [];
      const message = {
        id: "cm_" + crypto.randomBytes(4).toString("hex"),
        userId: user.id,
        nickname: user.nickname,
        text,
        createdAt: Date.now(),
      };
      room.chat.push(message);
      if (room.chat.length > 100) room.chat = room.chat.slice(-100);
      room.updatedAt = Date.now();
      saveStore(false);
      broadcastRoom(roomId, "room-chat", { message });
      return sendJSON(res, 200, { ok: true, message, room: serializeRoomForClient(room, user.id) });
    }

    if (req.method === "POST" && subPath === "transfer-owner") {
      if (room.ownerId !== user.id) return sendJSON(res, 403, { error: "仅房主可转让房主" });
      const body = await readBody(req);
      const targetId = String(body.targetUserId || "").trim();
      if (!targetId || targetId === user.id) {
        return sendJSON(res, 400, { error: "请选择其他房间成员" });
      }
      const member = (room.members || []).find((m) => m.userId === targetId);
      if (!member) {
        return sendJSON(res, 404, { error: "该玩家不在房间内" });
      }
      const prevName = user.nickname;
      const nextName = store.users[targetId]?.nickname || member.nickname;
      room.ownerId = targetId;
      room.ownerName = nextName;
      room.updatedAt = Date.now();
      saveStore(true);
      pushSystemChat(room, `${prevName} 将房主移交给了 ${nextName}`);
      broadcastRoom(roomId, "room-update");
      return sendJSON(res, 200, { ok: true, room: serializeRoomForClient(room, user.id) });
    }

    if (req.method === "POST" && subPath === "settings") {
      if (room.ownerId !== user.id) return sendJSON(res, 403, { error: "仅房主可修改" });
      const body = await readBody(req);
      if (body.name && String(body.name).trim()) {
        room.name = String(body.name).trim().slice(0, 32);
      }
      if (body.baseScore !== undefined) {
        room.baseScore = Math.max(1, Math.min(100, Number(body.baseScore) || 5));
      }
      if (body.dealerCapEnabled !== undefined) {
        room.dealerCapEnabled = Boolean(body.dealerCapEnabled);
      }
      if (body.dealerCapValue !== undefined) {
        room.dealerCapValue = Math.max(room.baseScore, Number(body.dealerCapValue) || room.baseScore * 3);
      }
      room.updatedAt = Date.now();
      saveStore();
      broadcastRoom(roomId, "room-update");
      return sendJSON(res, 200, { room: serializeRoomForClient(room, user.id) });
    }

    if (req.method === "DELETE" && subPath === "") {
      if (room.ownerId !== user.id) return sendJSON(res, 403, { error: "仅房主可结束结算" });
      const { leaderboard, transfers } = buildRoomStats(room);
      const summary = {
        roomName: room.name,
        roundCount: (room.rounds || []).length,
        leaderboard,
        transfers,
      };
      if (room.rounds && room.rounds.length > 0) {
        store.archivedRounds.push(...room.rounds);
      }
      delete store.rooms[roomId];
      saveStore();
      const clients = sseClients.get(roomId);
      if (clients) {
        const payload = JSON.stringify({ type: "room-dissolved", summary });
        for (const item of clients) {
          try {
            item.res.write(`event: room-dissolved\ndata: ${payload}\n\n`);
            item.res.end();
          } catch {}
        }
        sseClients.delete(roomId);
      }
      return sendJSON(res, 200, { ok: true, summary });
    }

    return sendJSON(res, 404, { error: "不支持的操作" });
  } catch (err) {
    console.error("[niulai-svc] error:", err);
    sendJSON(res, 500, { error: err?.message || "服务异常" });
  }
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`[niulai-svc] listening on 127.0.0.1:${PORT} | vision=${Boolean(ZHIPU_API_KEY)}`);
  });
}
