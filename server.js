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

// HF FREE - Smaller model that has a chance on free tier
app.post('/generate-hf', async (req, res) => {
  try {
    const { prompt } = req.body;
    console.log('HF request:', prompt);

    const response = await fetch('https://router.huggingface.co/hf-inference/models/THUDM/CogVideoX-2b', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${HF_KEY}`,
        'Content-Type': 'application/json',
        'x-wait-for-model': 'true'
      },
      body: JSON.stringify({
        inputs: prompt,
        parameters: {
          duration: 3
        }
      })
    });

    console.log('HF status:', response.status);
    console.log('HF content-type:', response.headers.get('content-type'));

    if (!response.ok) {
      const errText = await response.text();
      console.log('HF error:', errText);
      return res.json({ success: false, error: 'HF busy / no provider. Try again in 2 mins or top up Fal.' });
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('video')) {
      const buffer = await response.buffer();
      const base64 = buffer.toString('base64');
      const videoUrl = `data:video/mp4;base64,${base64}`;
      return res.json({ success: true, videoUrl });
    }

    const text = await response.text();
    console.log('HF text response:', text);
    return res.json({ success: false, error: 'HF returned no video: ' + text.slice(0, 200) });

  } catch (e) {
    console.log('HF exception:', e);
    res.json({ success: false, error: e.message });
  }
});

app.get('/', (req, res) => {
  res.send('EWAI Backend Running ✅');
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('EWAI Backend running on ' + PORT));
