const express = require('express');
const cors = require('cors');
const fetch = require('node-fetch');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const app = express();
app.use(cors());
app.use(express.json());

const FAL_KEY = process.env.FAL_KEY;
const HF_KEY = process.env.HF_KEY;

async function generateOneFal(prompt, duration, aspect_ratio){
  const response = await fetch('https://queue.fal.run/fal-ai/wan/v2.2-t2v/text-to-video', {
    method: 'POST',
    headers: {
      'Authorization': `Key ${FAL_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ prompt, duration, aspect_ratio })
  });
  const data = await response.json();
  if (data.detail) throw new Error(data.detail);
  const requestId = data.request_id;
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 2000));
    const status = await fetch(`https://queue.fal.run/fal-ai/wan/v2.2-t2v/text-to-video/requests/${requestId}/status`, {
      headers: { 'Authorization': `Key ${FAL_KEY}` }
    }).then(r => r.json());
    if (status.status === "COMPLETED") {
      const result = await fetch(`https://queue.fal.run/fal-ai/wan/v2.2-t2v/text-to-video/requests/${requestId}`, {
        headers: { 'Authorization': `Key ${FAL_KEY}` }
      }).then(r => r.json());
      return result.data.video.url;
    }
  }
  throw new Error('Fal timeout');
}

async function download(url, dest){
  const res = await fetch(url);
  const buf = await res.buffer();
  fs.writeFileSync(dest, buf);
}

app.post('/generate-fal', async (req, res) => {
  try {
    const { prompt, duration, aspect_ratio } = req.body;
    const dur = String(duration || "5");
    const ratio = aspect_ratio || "9:16";

    // 30s = 3 x 10s stitched
    if (dur === "30") {
      const urls = [];
      for (let i = 0; i < 3; i++) {
        const partPrompt = i === 0 ? prompt : prompt + `, continuation part ${i+1}, same scene, seamless`;
        const url = await generateOneFal(partPrompt, "10", ratio);
        urls.push(url);
      }

      // Try to merge with ffmpeg into ONE file
      try {
        const tmpDir = '/tmp/ewai30';
        if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
        const files = [];
        for (let i = 0; i < urls.length; i++) {
          const dest = path.join(tmpDir, `part${i}.mp4`);
          await download(urls[i], dest);
          files.push(dest);
        }
        const listFile = path.join(tmpDir, 'list.txt');
        fs.writeFileSync(listFile, files.map(f => `file '${f}'`).join('\n'));
        const outFile = path.join(tmpDir, 'merged.mp4');
        await new Promise((resolve, reject) => {
          exec(`ffmpeg -y -f concat -safe 0 -i ${listFile} -c copy ${outFile}`, (err) => err ? reject(err) : resolve());
        });
        const mergedBuf = fs.readFileSync(outFile);
        const videoUrl = `data:video/mp4;base64,${mergedBuf.toString('base64')}`;
        // Cleanup
        files.forEach(f => fs.unlinkSync(f));
        fs.unlinkSync(listFile);
        fs.unlinkSync(outFile);
        return res.json({ success: true, videoUrl, videos: urls, duration: 30 });
      } catch (mergeErr) {
        console.log('FFmpeg merge failed, returning parts:', mergeErr.message);
        // Fallback: return 3 clips, frontend can play them back-to-back
        return res.json({ success: true, videoUrl: urls[0], videos: urls, duration: 30 });
      }
    }

    // Normal 5s / 10s
    const videoUrl = await generateOneFal(prompt, dur, ratio);
    res.json({ success: true, videoUrl, duration: Number(dur) });

  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

app.post('/generate-hf', async (req, res) => {
  try {
    const { prompt } = req.body;
    const response = await fetch('https://router.huggingface.co/hf-inference/models/Wan-AI/Wan2.1-T2V-1.3B', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${HF_KEY}`,
        'Content-Type': 'application/json',
        'x-wait-for-model': 'true'
      },
      body: JSON.stringify({ inputs: prompt })
    });
    if (!response.ok) {
      return res.json({ success: false, error: 'HF busy / no provider. Try again in 2 mins or top up Fal.' });
    }
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('video')) {
      const buffer = await response.buffer();
      const videoUrl = `data:video/mp4;base64,${buffer.toString('base64')}`;
      return res.json({ success: true, videoUrl });
    }
    res.json({ success: false, error: 'HF returned no video' });
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

app.get('/', (req, res) => {
  res.send('EWAI Backend Running ✅');
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('EWAI Backend running on ' + PORT));
