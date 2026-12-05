import assert from "node:assert/strict";
import { evaluateHand, compareDealerPriority, settleRound, computeMinimalTransfers } from "./server.mjs";

// 1. 田蒂截图原例：30,291 -> 0+9+1=10，剩 3+2=5 -> 牛五
const h1 = evaluateHand(30291);
assert.equal(h1.level, 5);
assert.equal(h1.label, "牛五");
assert.equal(h1.multiplier, 1);

// 2. 牛牛（3x）：37082 -> 3+7+0=10，剩 8+2=10 -> 牛牛
const h2 = evaluateHand(37082);
assert.equal(h2.level, 10);
assert.equal(h2.label, "牛牛");
assert.equal(h2.multiplier, 3);

// 3. 6 位数取后 5 位：137082 -> 37082 -> 牛牛
const h3 = evaluateHand(137082);
assert.equal(h3.level, 10);
assert.equal(h3.isOverFive, true);

// 4. 4 位数直接判无牛：8540 -> 无牛
const h4 = evaluateHand(8540);
assert.equal(h4.isUnderFive, true);
assert.equal(h4.level, 0);

// 5. 定擂主尾数排序：0 > 9 > 8 > ... > 1，同尾数往左逐位比
assert.ok(compareDealerPriority(12340, 99999) > 0, "尾数 0 必须大于尾数 9");
assert.ok(compareDealerPriority(12300, 12390) > 0, "个位同 0 时，倒数第二位 0 大于 9");
assert.ok(compareDealerPriority(12399, 12389) > 0, "个位同 9 时，倒数第二位 9 大于 8");

// 6. 田蒂群聊原例验证：擂主牛七，挑战者牛牛(+15)、牛七(-10)、牛一(-10)、无牛(-10)，擂主 +15
const r1 = settleRound([
  { playerId: "d", name: "你", damage: 28034 },     // 2+8+0=10, 3+4=7 牛七, 尾数4 (手动指定擂主测试)
  { playerId: "a", name: "老王", damage: 37082 },   // 牛牛
  { playerId: "b", name: "老李", damage: 19034 },   // 牛七
  { playerId: "c", name: "老张", damage: 55001 },   // 5+5+0=10, 0+1=1 牛一
  { playerId: "e", name: "老赵", damage: 11123 },   // 无牛
], { baseScore: 5, manualDealerId: "d" });

const byId = Object.fromEntries(r1.players.map((p) => [p.playerId, p]));
assert.equal(byId.a.delta, 15, "挑战者牛牛赢牛七擂主应 +15");
assert.equal(byId.b.delta, -10, "挑战者牛七平牛七擂主，擂主大半点胜，挑战者应 -10");
assert.equal(byId.c.delta, -10, "挑战者牛一输牛七擂主，按擂主牛七算应 -10");
assert.equal(byId.e.delta, -10, "挑战者无牛输牛七擂主应 -10");
assert.equal(byId.d.delta, 15, "擂主净胜 +15");
assert.equal(r1.players.reduce((s, p) => s + p.delta, 0), 0, "整局零和");

// 7. 4 位数当擂主通赔验证（8540 尾数 0 最大自动当擂主，哪怕挑战者也是无牛也要赔！）
const r2 = settleRound([
  { playerId: "d", name: "四位擂主", damage: 8540 }, // 4 位，尾数 0 最大自动当擂主 -> 通赔
  { playerId: "a", name: "无牛挑战者", damage: 11123 }, // 无牛 (1x -> +5)
  { playerId: "b", name: "牛牛挑战者", damage: 37082 }, // 牛牛 (3x -> +15)
], { baseScore: 5 });

assert.equal(r2.dealerId, "d");
assert.equal(r2.dealerAllLose, true);
const byId2 = Object.fromEntries(r2.players.map((p) => [p.playerId, p]));
assert.equal(byId2.a.delta, 5, "4 位擂主通赔时，无牛挑战者也赢 5 分");
assert.equal(byId2.b.delta, 15, "4 位擂主通赔时，牛牛挑战者赢 15 分");
assert.equal(byId2.d.delta, -20, "4 位擂主共扣 20 分");

// 8. 最简流向验证
const tf = computeMinimalTransfers([
  { playerId: "a", name: "A", totalScore: 20 },
  { playerId: "b", name: "B", totalScore: -15 },
  { playerId: "c", name: "C", totalScore: -5 },
]);
assert.equal(tf.length, 2);
assert.equal(tf[0].points + tf[1].points, 20);

console.log("ALL NIULAI RULE TESTS PASSED ✅");
