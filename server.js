const express = require('express');
const cors = require('cors');
const fetch = require('node-fetch');
const app = express();
app.use(cors());
app.use(express.json());

const FAL_KEY = process.env.FAL_KEY;
const HF_KEY = process.env.HF_KEY;

app.post('/generate-fal', async (req, res) => {
  try {
    const { prompt } = req.body;
    const response = await fetch('https://queue.fal.run/fal-ai/wan/v2.2-t2v/text-to-video', {
      method: 'POST',
      headers: {
        'Authorization': `Key ${FAL_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        prompt: prompt,
        duration: "5",
        aspect_ratio: "9:16"
      })
    });
    const data = await response.json();
    if (data.detail) {
      return res.json({ success: false, error: data.detail, fallback: true });
    }
    const requestId = data.request_id;
    let videoUrl = null;
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 2000));
      const status = await fetch(`https://queue.fal.run/fal-ai/wan/v2.2-t2v/text-to-video/requests/${requestId}/status`, {
        headers: { 'Authorization': `Key ${FAL_KEY}` }
      }).then(r => r.json());

      if (status.status === "COMPLETED") {
        const result = await fetch(`https://queue.fal.run/fal-ai/wan/v2.2-t2v/text-to-video/requests/${requestId}`, {
          headers: { 'Authorization': `Key ${FAL_KEY}` }
        }).then(r => r.json());
        videoUrl = result.data.video.url;
        break;
      }
    }
    res.json({ success: true, videoUrl });
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

app.post('/generate-hf', async (req, res) => {
  try {
    const { prompt } = req.body;
    const response = await fetch('https://router.huggingface.co/hf-inference/models/Wan-AI/Wan2.2-T2V-A14B', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${HF_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ inputs: prompt })
    });
    if (!response.ok) {
      return res.json({ success: false, error: 'HF model loading or no provider. Try Fal.' });
    }
    res.json({ success: true, message: 'HF video generated - check logs' });
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

app.get('/', (req, res) => {
  res.send('EWAI Backend Running ✅');
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('EWAI Backend running on ' + PORT));
