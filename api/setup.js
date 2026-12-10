// api/setup.js — tells the unlock screen which settings are in place, so a new owner
// sees exactly what to fix instead of a locked screen. It only says yes or no for each
// setting and never shows a value.
import { licenseState } from './_license.js';

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const key = String(process.env.ADMIN_KEY || '').trim();
  res.status(200).json({
    admin: !key ? 'missing' : key.length < 8 ? 'short' : 'ok',
    license: licenseState(),
    printify: !!String(process.env.PRINTIFY_TOKEN || '').trim(),
    blob: !!process.env.BLOB_READ_WRITE_TOKEN,
  });
}
