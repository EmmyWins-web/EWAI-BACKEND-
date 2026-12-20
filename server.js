// EWAI Backend - server.js
// Run: npm install express cors node-fetch dotenv
// Env: FAL_KEY=your_fal_key  PORT=3000

require('dotenv').config();
const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

const PORT = process.env.PORT || 3000;
const FAL_KEY = process.env.FAL_KEY;

// ---------- HEALTH ----------
app.get('/', (req, res) => {
  res.json({ ok: true, service: 'EWAI Backend', version: '2.0', fal: !!FAL_KEY });
});
app.get('/health', (req, res) => res.json({ ok: true }));

// ---------- HELPERS ----------
async function falGenerate({ prompt, duration = '5', aspect_ratio = '16:9' }) {
  if (!FAL_KEY) throw new Error('FAL_KEY not set on server');

  // Fal queue API - text to video
  const submitRes = await fetch('https://queue.fal.run/fal-ai/minimax/video-01-live', {
    method: 'POST',
    headers: {
      'Authorization': `Key ${FAL_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      prompt: prompt,
      duration: String(duration),
      aspect_ratio: aspect_ratio
    })
  });

  const submit = await submitRes.json();
  if (!submitRes.ok) {
    throw new Error(submit.detail || submit.message || 'Fal submit failed');
  }

  const requestId = submit.request_id;
  const statusUrl = submit.status_url;
  const responseUrl = submit.response_url;

  if (!requestId && !statusUrl) throw new Error('Fal did not return request_id');

  // Poll for result
  const pollUrl = statusUrl || `https://queue.fal.run/fal-ai/minimax/video-01-live/requests/${requestId}/status`;
  const resultUrl = responseUrl || `https://queue.fal.run/fal-ai/minimax/video-01-live/requests/${requestId}`;

  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 3000));

    const statusRes = await fetch(pollUrl, {
      headers: { 'Authorization': `Key ${FAL_KEY}` }
    });
    const status = await statusRes.json();

    if (status.status === 'COMPLETED' || status.status === 'completed') {
      const resultRes = await fetch(resultUrl, {
        headers: { 'Authorization': `Key ${FAL_KEY}` }
      });
      const result = await resultRes.json();
      const videoUrl =
        result.video?.url ||
        result.video_url ||
        result.output?.video?.url ||
        result.url;
      if (!videoUrl) throw new Error('Fal completed but no video URL: ' + JSON.stringify(result).slice(0, 300));
      return videoUrl;
    }

    if (status.status === 'ERROR' || status.status === 'error') {
      throw new Error(status.error || 'Fal generation error');
    }
  }
  throw new Error('Fal timeout - try again');
}

// ---------- CREATE VIDEO ----------
app.post('/generate-fal', async (req, res) => {
  try {
    const { prompt, duration = '5', aspect_ratio = '16:9' } = req.body || {};
    if (!prompt || !prompt.trim()) {
      return res.status(400).json({ success: false, error: 'Prompt is required' });
    }

    const videoUrl = await falGenerate({
      prompt: prompt.trim(),
      duration: String(duration),
      aspect_ratio: aspect_ratio
    });

    return res.json({ success: true, videoUrl });
  } catch (e) {
    console.error('generate-fal error:', e);
    return res.status(500).json({ success: false, error: e.message || 'Generation failed' });
  }
});

// ---------- MOVIE STUDIO ----------
app.post('/generate-movie', async (req, res) => {
  try {
    const {
      title = 'Untitled Movie',
      script = '',
      scenes = [],
      characters = [],
      lipSync = true,
      voiceover = true,
      voiceoverPreset = 'none',
      voiceoverFile = '',
      style = 'cinematic',
      aspect_ratio = '16:9'
    } = req.body || {};

    if (!script && (!scenes || scenes.length === 0)) {
      return res.status(400).json({ success: false, error: 'Script / scenes required' });
    }

    const STYLE_SUFFIX = {
      cinematic: ', cinematic, dramatic lighting, slow camera push-in, film grain, 4K, moody atmosphere',
      photorealistic: ', photorealistic, natural light, product commercial, ultra detailed, 4K',
      anime: ', anime style, vibrant colors, bold outlines, highly detailed',
      dreamy: ', dreamy soft light, vintage film look, nostalgic, poetic B-roll'
    };

    const suffix = STYLE_SUFFIX[style] || STYLE_SUFFIX.cinematic;

    // Build scene list: use provided scenes, or split script
    let sceneList = [];
    if (Array.isArray(scenes) && scenes.length > 0) {
      sceneList = scenes;
    } else {
      const parts = String(script).split(/\n\s*\n/).filter(p => p.trim());
      sceneList = parts.map(p => ({ title: p.split('\n')[0].slice(0, 60), text: p, characters: [] }));
      if (sceneList.length === 0) sceneList = [{ title: 'Scene 1', text: script, characters: [] }];
    }

    // Generate one clip per scene (sequential to avoid Fal rate limit)
    const results = [];
    for (let i = 0; i < sceneList.length; i++) {
      const scene = sceneList[i];
      const charNames = (scene.characters || [])
        .map(c => (typeof c === 'string' ? c : c?.name))
        .filter(Boolean)
        .join(', ');

      const scenePrompt = [
        `${title} - Scene ${i + 1}: ${scene.title || ''}`,
        scene.text || '',
        charNames ? `Characters in scene: ${charNames}.` : '',
        lipSync ? 'Characters speaking to camera, natural lip-sync, mouth moves with dialogue.' : '',
        voiceover && voiceoverPreset !== 'none' ? `Voiceover style: ${voiceoverPreset}.` : '',
        voiceoverFile ? `Voiceover audio provided: ${voiceoverFile}.` : '',
        `Style: ${style}${suffix}`
      ].filter(Boolean).join(' ').slice(0, 1200);

      try {
        const videoUrl = await falGenerate({
          prompt: scenePrompt,
          duration: '5',
          aspect_ratio: aspect_ratio
        });
        results.push({ scene: i + 1, title: scene.title || `Scene ${i + 1}`, videoUrl });
      } catch (e) {
        console.error(`Scene ${i + 1} failed:`, e.message);
        results.push({ scene: i + 1, title: scene.title || `Scene ${i + 1}`, videoUrl: null, error: e.message });
      }
    }

    const okScenes = results.filter(r => r.videoUrl);
    if (okScenes.length === 0) {
      return res.status(500).json({ success: false, error: 'All scenes failed. Check FAL_KEY / Fal balance.', scenes: results });
    }

    // Frontend expects a single videoUrl (first scene) + scenes[] for the rest.
    // Full movie stitching happens in the browser with FFmpeg (My Videos > Merge).
    return res.json({
      success: true,
      videoUrl: okScenes[0].videoUrl,
      scenes: results,
      title,
      creditsUsed: okScenes.length
    });

  } catch (e) {
    console.error('generate-movie error:', e);
    return res.status(500).json({ success: false, error: e.message || 'Movie generation failed' });
  }
});

// ---------- 404 ----------
app.use((req, res) => res.status(404).json({ success: false, error: 'Not found: ' + req.path }));

app.listen(PORT, () => console.log(`EWAI Backend running on port ${PORT} | FAL_KEY ${FAL_KEY ? 'SET' : 'MISSING'}`));
