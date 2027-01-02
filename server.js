const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3001;
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const FRONTEND_DIR = path.resolve(__dirname, '..', 'frontend');

const MIME_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(FRONTEND_DIR));

app.get('/health', (req, res) => {
  res.json({ ok: true, hasToken: Boolean(BOT_TOKEN), hasChatId: Boolean(CHAT_ID) });
});

function buildInvoice({ items = [], subtotal = 0, phone = '', location = '', lang = 'en' }) {
  const invoiceNo = 'KRM-' + Date.now().toString().slice(-6);
  const header = lang === 'km'
    ? `🧾 វិក្កយបត្រ KROMA (${invoiceNo})`
    : `🧾 KROMA INVOICE (${invoiceNo})`;

  const lines = items.map((item, idx) => {
    const qty = Number(item.qty || 1);
    const price = Number(item.price || 0);
    return `${idx + 1}. ${item.title || 'Item'} (${item.color || '-'}, ${item.size || '-'}) x${qty} — $${(price * qty).toFixed(2)}`;
  });

  const computedSubtotal =
    Number(subtotal) > 0
      ? Number(subtotal)
      : items.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.qty || 1), 0);

  return [
    header,
    '----------------------',
    ...lines,
    '----------------------',
    `${lang === 'km' ? '💰 សរុប' : '💰 Subtotal'}: $${computedSubtotal.toFixed(2)}`,
    `${lang === 'km' ? '📞 លេខទូរស័ព្ទ' : '📞 Phone'}: ${phone || 'N/A'}`,
    `${lang === 'km' ? '📍 ទីតាំង' : '📍 Location'}: ${location || 'N/A'}`
  ].join('\n');
}

function resolveFrontendImage(fileName) {
  const safeName = path.basename(String(fileName || ''));
  if (!safeName) return null;
  const filePath = path.resolve(FRONTEND_DIR, safeName);
  if (!filePath.startsWith(FRONTEND_DIR + path.sep) && filePath !== FRONTEND_DIR) return null;
  if (!fs.existsSync(filePath)) return null;
  return { safeName, filePath };
}

async function sendLocalPhoto(fileName, caption) {
  const resolved = resolveFrontendImage(fileName);
  if (!resolved) return false;

  const { safeName, filePath } = resolved;
  const ext = path.extname(safeName).toLowerCase();
  const buffer = fs.readFileSync(filePath);

  const form = new FormData();
  form.append('chat_id', String(CHAT_ID));
  form.append('photo', new Blob([buffer], { type: MIME_TYPES[ext] || 'application/octet-stream' }), safeName);
  if (caption) form.append('caption', caption.slice(0, 1024));

  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendPhoto`, {
    method: 'POST',
    body: form
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    console.error('Telegram sendPhoto failed:', data.description || res.statusText);
    return false;
  }
  return true;
}

app.post('/api/telegram-checkout', async (req, res) => {
  try {
    if (!BOT_TOKEN || !CHAT_ID) {
      return res.status(500).json({ ok: false, error: 'Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID' });
    }

    const { items = [], subtotal = 0, phone = '', location = '', lang = 'en' } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ ok: false, error: 'Cart is empty' });
    }

    const invoice = buildInvoice({ items, subtotal, phone, location, lang });
    const uniqueImgs = [...new Set(items.map((i) => i && i.img).filter(Boolean))];

    let sentWithPhoto = false;
    if (uniqueImgs.length > 0) {
      sentWithPhoto = await sendLocalPhoto(uniqueImgs[0], invoice);
    }

    if (!sentWithPhoto) {
      const msgRes = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: String(CHAT_ID), text: invoice })
      });
      const msgData = await msgRes.json().catch(() => ({}));
      if (!msgRes.ok || !msgData.ok) {
        return res.status(502).json({ ok: false, error: msgData.description || 'Telegram sendMessage failed' });
      }
    }

    for (const img of uniqueImgs.slice(sentWithPhoto ? 1 : 0, 5)) {
      await sendLocalPhoto(img, '').catch(() => {});
    }

    return res.json({ ok: true });
  } catch (err) {
    console.error('Checkout error:', err);
    return res.status(500).json({ ok: false, error: 'Checkout server error' });
  }
});

app.get('/', (req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`KROMA backend + frontend running on http://localhost:${PORT}`);
});
