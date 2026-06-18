const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());

// 同时托管静态文件，这样手机也能直接访问游戏
app.use(express.static(__dirname));

// ==================== 排行榜数据文件 ====================
const DATA_FILE = path.join(__dirname, 'leaderboard-data.json');
const MAX_SLOTS = 7;

function loadData() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf-8');
      return JSON.parse(raw);
    }
  } catch (e) {
    console.error('读取数据文件失败:', e.message);
  }
  return [];
}

function saveData(data) {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    console.error('写入数据文件失败:', e.message);
  }
}

// ==================== SSE 客户端管理（实时推送） ====================
const sseClients = [];

function broadcastLeaderboard() {
  const data = loadData();
  data.sort((a, b) => b.score - a.score);
  const top7 = data.slice(0, MAX_SLOTS);

  // 补齐空位
  const display = [];
  for (let i = 0; i < MAX_SLOTS; i++) {
    if (i < top7.length) {
      display.push(top7[i]);
    } else {
      display.push({ name: '', score: 0, _empty: true });
    }
  }

  const message = `data: ${JSON.stringify(display)}\n\n`;
  sseClients.forEach(client => {
    try {
      client.write(message);
    } catch (e) {
      // 客户端已断开，会在下面清理
    }
  });
}

// 清理断开的 SSE 客户端
setInterval(() => {
  for (let i = sseClients.length - 1; i >= 0; i--) {
    if (sseClients[i].destroyed) {
      sseClients.splice(i, 1);
    }
  }
}, 10000);

// ==================== API 路由 ====================

// 获取排行榜（HTTP 轮询备用）
app.get('/api/leaderboard', (_req, res) => {
  const data = loadData();
  data.sort((a, b) => b.score - a.score);
  const top7 = data.slice(0, MAX_SLOTS);

  const display = [];
  for (let i = 0; i < MAX_SLOTS; i++) {
    if (i < top7.length) {
      display.push(top7[i]);
    } else {
      display.push({ name: '', score: 0, _empty: true });
    }
  }

  res.json(display);
});

// SSE 实时推送 — 排行榜变化时自动广播
app.get('/api/leaderboard/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',   // 禁用 nginx 缓冲
  });

  res.write('event: connected\ndata: {}\n\n');
  sseClients.push(res);

  // 立即发送当前排行榜
  broadcastLeaderboard();

  req.on('close', () => {
    const idx = sseClients.indexOf(res);
    if (idx >= 0) sseClients.splice(idx, 1);
  });
});

// 提交成绩
app.post('/api/score', (req, res) => {
  const { name, score } = req.body;
  if (!name || typeof score !== 'number' || score < 0) {
    return res.status(400).json({ error: '参数无效' });
  }

  const data = loadData();

  // 查找同一玩家已有记录
  const existing = data.find(e => e.name === name);
  if (existing) {
    if (score > existing.score) {
      existing.score = score;
      existing.time = Date.now();
    }
  } else {
    data.push({ name, score, time: Date.now() });
  }

  // 排序，只保留前 7 名
  data.sort((a, b) => b.score - a.score);
  const trimmed = data.slice(0, MAX_SLOTS);

  saveData(trimmed);

  // 广播更新给所有连接的客户端
  broadcastLeaderboard();

  res.json({ ok: true, rank: trimmed.findIndex(e => e.name === name) + 1 });
});

// 重置排行榜
app.delete('/api/leaderboard', (_req, res) => {
  saveData([]);
  broadcastLeaderboard();
  res.json({ ok: true });
});

// ==================== 启动服务器 ====================
const PORT = process.env.PORT || 3456;

// 获取本机局域网 IP
function getLocalIP() {
  const { networkInterfaces } = require('os');
  const nets = networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return '127.0.0.1';
}

app.listen(PORT, '0.0.0.0', () => {
  const localIP = getLocalIP();
  console.log('');
  console.log('  🏗️  叠叠乐排行榜服务器 已启动');
  console.log('  ──────────────────────────────────────');
  console.log('');
  console.log(`  本机调试:  http://localhost:${PORT}`);
  console.log(`  同 WiFi:   http://${localIP}:${PORT}`);
  console.log('');
  console.log('  📤 把链接发给朋友 —');
  console.log('     ├─ 游戏入口:     /index.html');
  console.log('     └─ 排行榜大屏:   /leaderboard.html');
  console.log('');
  console.log('  🌐 想让不同 WiFi 的人也能玩：');
  console.log('     1. 新开终端运行:  ngrok http ' + PORT);
  console.log('     2. 把 ngrok 显示的 https 地址发给朋友');
  console.log('     3. 朋友直接打开就能玩，无需装任何东西');
  console.log('');
  console.log('  🔗 想要永久链接：把整个文件夹推送到 GitHub，');
  console.log('     然后在 Render.com 一键部署（render.yaml 已配好）');
  console.log('');
});
