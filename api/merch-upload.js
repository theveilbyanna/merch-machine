// api/merch-upload.js — lets Merch Machine send big design files straight from your phone
// to Vercel Blob (too big to pass through a function), so Printify can fetch them by link.
// Only works with your ADMIN_KEY and an activated license.
import crypto from 'node:crypto';
import { handleUpload } from '@vercel/blob/client';
import { licenseOk } from './_license.js';

function okKey(given) {
  const key = String(process.env.ADMIN_KEY || '').trim();
  if (key.length < 8 || !licenseOk()) return false;
  const got = String(given || '').trim();
  if (!key || got.length !== key.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(key)); } catch (e) { return false; }
}

export default async function handler(req, res) {
  let body = req.body || {};
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  try {
    const out = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        if (!okKey(clientPayload)) throw new Error('Wrong admin key.');
        if (!/^merch\//.test(pathname)) throw new Error('Uploads go in the merch folder.');
        return {
          allowedContentTypes: ['image/png', 'image/jpeg', 'image/webp'],
          maximumSizeInBytes: 60 * 1024 * 1024,
          addRandomSuffix: true,
          tokenPayload: '',
        };
      },
    });
    res.status(200).json(out);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Upload refused.' });
  }
}
