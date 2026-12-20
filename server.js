require('dotenv').config();
const express = require('express');
const cors = require('cors');
const app = express();
app.use(cors());
app.use(express.json({ limit: '20mb' }));

const PORT = process.env.PORT || 3000;
const AGNES_KEY = process.env.AGNES_API_KEY || process.env.AGNES_KEY;
const MINIMAX_KEY = process.env.MINIMAX_API_KEY;
const FAL_KEY = process.env.FAL_KEY || process.env.FAL_API_KEY;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- AGNES - FREE / STARTER ----------
async function agnesGenerate(prompt, duration = 5) {
  if (!AGNES_KEY) throw new Error('No AGNES_API_KEY');
  const seconds = String(Math.min(12, Math.max(4, parseInt(duration) || 5)));
  const createRes = await fetch('https://apihub.agnes-ai.com/v1/videos', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${AGNES_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'agnes-video-2.5-flash', prompt, seconds, size: '720P', mode: 'text' })
  });
  const createData = await createRes.json().catch(() => ({}));
  if (!createRes.ok) throw new Error('Agnes create failed: ' + JSON.stringify(createData).slice(0,300));
  const videoId = createData.video_id || createData.id || createData.task_id;
  if (!videoId) throw new Error('Agnes no video_id');
  for (let i = 0; i < 90; i++) {
    await sleep(3000);
    const pollRes = await fetch(`https://apihub.agnes-ai.com/agnesapi?video_id=${videoId}&model_name=agnes-video-2.5-flash`, { headers: { 'Authorization': `Bearer ${AGNES_KEY}` } });
    const poll = await pollRes.json().catch(() => ({}));
    const status = (poll.status || poll.state || '').toLowerCase();
    const url = poll.url || poll.video_url || poll?.metadata?.url || poll?.data?.url;
    if ((status === 'completed' || status === 'succeeded' || status === 'success') && url) return url;
    if (status === 'failed' || status === 'error') throw new Error('Agnes failed: ' + JSON.stringify(poll).slice(0,300));
    if (url && status !== 'pending' && status !== 'processing' && status !== 'queued') return url;
  }
  throw new Error('Agnes timeout - free queue busy');
}

// ---------- MINIMAX - PRO ----------
async function minimaxGenerate(prompt, duration = 6) {
  if (!MINIMAX_KEY) throw new Error('No MINIMAX_API_KEY');
  const dur = parseInt(duration) >= 10 ? 10 : 6;
  const createRes = await fetch('https://api.minimax.io/v1/video_generation', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${MINIMAX_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'MiniMax-Hailuo-2.3', prompt: prompt.slice(0,2000), duration: dur, resolution: '768P', prompt_optimizer: true })
  });
  const createData = await createRes.json().catch(() => ({}));
  const taskId = createData.task_id || createData.data?.task_id;
  if (!taskId) throw new Error('MiniMax no task_id: ' + JSON.stringify(createData).slice(0,300));
  for (let i = 0; i < 60; i++) {
    await sleep(5000);
    const pollRes = await fetch(`https://api.minimax.io/v1/query/video_generation?task_id=${taskId}`, { headers: { 'Authorization': `Bearer ${MINIMAX_KEY}` } });
    const poll = await pollRes.json().catch(() => ({}));
    const status = poll.status || poll.data?.status || '';
    if (status === 'Success' || status === 'succeeded') {
      const fileId = poll.file_id || poll.data?.file_id;
      const fileRes = await fetch(`https://api.minimax.io/v1/files/retrieve?file_id=${fileId}`, { headers: { 'Authorization': `Bearer ${MINIMAX_KEY}` } });
      const fileData = await fileRes.json().catch(() => ({}));
      const url = fileData.file?.download_url || fileData.download_url || fileData.data?.file?.download_url;
      if (url) return url;
      throw new Error('MiniMax file failed');
    }
    if (status === 'Fail' || status === 'failed') throw new Error('MiniMax failed');
  }
  throw new Error('MiniMax timeout');
}

// ---------- FAL - PREMIUM / STUDIO ----------
async function falGenerate(prompt, duration = 5, ratio = '16:9') {
  if (!FAL_KEY) throw new Error('No FAL_KEY');
  const model = 'fal-ai/minimax/hailuo-2.3/pro/text-to-video';
  const res = await fetch(`https://fal.run/${model}`, {
    method: 'POST',
    headers: { 'Authorization': `Key ${FAL_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, duration: String(duration), aspect_ratio: ratio })
  });
  const data = await res.json().catch(() => ({}));
  const url = data.video?.url || data.url || data.video_url;
  if (!res.ok || !url) throw new Error('Fal failed: ' + JSON.stringify(data).slice(0,300));
  return url;
}

// ---------- PLAN ROUTER ----------
function getPlan(req) {
  const p = (req.body.plan || req.body.userPlan || '').toLowerCase();
  if (p.includes('studio') || p.includes('premium')) return 'premium';
  if (p.includes('pro')) return 'pro';
  return 'free'; // Starter / Free / no plan = Agnes
}

async function generateByPlan(prompt, duration, ratio, plan) {
  const errors = [];
  // Strict order by plan, then fallback DOWN so user never gets error
  const order = plan === 'premium' ? ['fal','minimax','agnes']
              : plan === 'pro' ? ['minimax','agnes','fal']
              : ['agnes','minimax','fal'];

  for (const provider of order) {
    try {
      if (provider === 'agnes' && AGNES_KEY) return { videoUrl: await agnesGenerate(prompt, duration), provider: 'agnes-free', plan };
      if (provider === 'minimax' && MINIMAX_KEY) return { videoUrl: await minimaxGenerate(prompt, duration), provider: 'minimax-hailuo', plan };
      if (provider === 'fal' && FAL_KEY) return { videoUrl: await falGenerate(prompt, duration, ratio), provider: 'fal', plan };
    } catch (e) { errors.push(provider + ': ' + e.message); console.log(errors[errors.length-1]); }
  }
  throw new Error(errors.join(' | ') || 'No API keys set. Add AGNES_API_KEY / MINIMAX_API_KEY / FAL_KEY in Render');
}

app.get('/', (req, res) => res.json({ ok: true, providers: { agnes: !!AGNES_KEY, minimax: !!MINIMAX_KEY, fal: !!FAL_KEY } }));
app.get('/health', (req, res) => res.json({ ok: true, agnes: !!AGNES_KEY, minimax: !!MINIMAX_KEY, fal: !!FAL_KEY }));

app.post('/generate-fal', async (req, res) => {
  try {
    const { prompt, duration = 5, aspect_ratio } = req.body;
    if (!prompt) return res.json({ success: false, error: 'prompt required' });
    const plan = getPlan(req);
    const result = await generateByPlan(prompt, duration, aspect_ratio, plan);
    res.json({ success: true, videoUrl: result.videoUrl, provider: result.provider, plan: result.plan });
  } catch (e) { res.json({ success: false, error: e.message }); }
});

app.post('/generate', async (req, res) => {
  try {
    const { prompt, duration = 5, aspect_ratio } = req.body;
    const plan = getPlan(req);
    const result = await generateByPlan(prompt, duration, aspect_ratio, plan);
    res.json({ success: true, videoUrl: result.videoUrl, provider: result.provider, plan: result.plan });
  } catch (e) { res.json({ success: false, error: e.message }); }
});

app.post('/generate-movie', async (req, res) => {
  try {
    const { title, script, scenes, aspect_ratio } = req.body;
    const plan = getPlan(req);
    const list = scenes && scenes.length ? scenes : [{ text: script || '', title: title || 'Scene 1' }];
    const results = [];
    for (let i = 0; i < list.length; i++) {
      const sceneText = list[i].text || list[i].prompt || script || title;
      try {
        const r = await generateByPlan(`${title || 'EWAI Movie'} Scene ${i+1}: ${sceneText} cinematic`, 5, aspect_ratio, plan);
        results.push({ scene: i+1, videoUrl: r.videoUrl, provider: r.provider });
      } catch (e) { results.push({ scene: i+1, videoUrl: null, error: e.message }); }
    }
    const first = results.find(r => r.videoUrl);
    if (!first) return res.json({ success: false, error: 'All scenes failed: ' + results.map(r=>r.error).join(' | ') });
    res.json({ success: true, videoUrl: first.videoUrl, provider: first.provider, plan, scenes: results });
  } catch (e) { res.json({ success: false, error: e.message }); }
});

app.listen(PORT, () => console.log(`EWAI on ${PORT} | Agnes:${!!AGNES_KEY} MiniMax:${!!MINIMAX_KEY} Fal:${!!FAL_KEY}`));
