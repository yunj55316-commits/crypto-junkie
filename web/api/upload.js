// POST /api/upload — pins a token logo to IPFS through Pinata and returns the gateway URL.
//
// The body is the image itself (not multipart): the browser posts the File with its own
// content-type. The type is re-checked from the magic bytes, so a mislabelled or non-image
// body is rejected. `logo` on a launched token is capped at 512 bytes on chain, and a gateway
// URL is ~70, so the URL from this endpoint always fits.
import { PINATA_JWT, ipfsUrl, pinFile, readBody, send, sniffImage } from './_pinata.js';

// Vercel caps a function request at 4.5 MB; a logo needs far less than that.
const MAX_BYTES = 2 * 1024 * 1024;
const EXTENSION = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    return send(res, 405, { error: 'POST an image body to this endpoint.' });
  }
  if (!PINATA_JWT) {
    return send(res, 501, {
      error: 'PINATA_JWT is not configured on the server. Set it in the Vercel project environment.',
    });
  }

  let body;
  try {
    body = await readBody(req, MAX_BYTES);
  } catch (err) {
    return send(res, err.statusCode || 400, { error: err.message });
  }
  if (body.length === 0) return send(res, 400, { error: 'Empty request body.' });

  const contentType = sniffImage(body);
  if (!contentType) {
    return send(res, 415, { error: 'Use a PNG, JPEG, WebP or GIF image.' });
  }

  const filename = `logo-${Date.now().toString(36)}.${EXTENSION[contentType]}`;
  try {
    const cid = await pinFile({ body, filename, contentType, name: filename });
    const url = ipfsUrl(cid);
    return send(res, 200, {
      cid,
      ipfs: `ipfs://${cid}`,
      url,
      bytes: url.length,
      size: body.length,
      type: contentType,
    });
  } catch (err) {
    return send(res, err.statusCode || 502, { error: err.message });
  }
}
