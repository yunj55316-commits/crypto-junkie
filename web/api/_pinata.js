// Server-only helpers for the Pinata endpoints. The JWT lives in the deployment's environment
// and is never sent to the browser: the portal posts a file to /api/upload and gets a URL back.
//
// Pinata v3 files API: POST https://uploads.pinata.cloud/v3/files (multipart, Bearer JWT) with
// `network=public` so the CID is readable from any public gateway. The JSON upload endpoint is
// not used here — the token metadata document is served live from /api/token/<address>.
const UPLOAD_URL = 'https://uploads.pinata.cloud/v3/files';

export const PINATA_JWT = process.env.PINATA_JWT || '';

/** Public gateway base URL, without a trailing slash. */
export function gatewayBase() {
  const configured = (process.env.PINATA_GATEWAY || '').trim();
  if (!configured) return 'https://gateway.pinata.cloud';
  const withScheme = /^https?:\/\//.test(configured) ? configured : `https://${configured}`;
  return withScheme.replace(/\/+$/, '');
}

/** HTTPS URL a browser (and a token list) can load the pinned file from. */
export function ipfsUrl(cid) {
  return `${gatewayBase()}/ipfs/${cid}`;
}

/** Pins one file to the public IPFS network and resolves with its CID. */
export async function pinFile({ body, filename, contentType, name }) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(body)], { type: contentType }), filename);
  form.append('network', 'public');
  form.append('name', name || filename);

  const response = await fetch(UPLOAD_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${PINATA_JWT}` },
    body: form,
  });

  const text = await response.text();
  if (!response.ok) {
    // A rejected credential is a configuration problem, not an upstream failure: say which it is,
    // because "token signature is invalid" from Pinata is otherwise easy to misread as a bad image.
    const credentialRejected = response.status === 401 || response.status === 403;
    const detail = text.slice(0, 300);
    throw Object.assign(
      new Error(
        credentialRejected
          ? `Pinata rejected the server's credential (${response.status}): ${detail} — PINATA_JWT is invalid, revoked, or was signed with a rotated secret. Issue a new key in app.pinata.cloud → API Keys.`
          : `Pinata rejected the upload (${response.status}): ${detail}`,
      ),
      { statusCode: credentialRejected ? 401 : 502 },
    );
  }
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('Pinata returned a non-JSON response.'), { statusCode: 502 });
  }
  const cid = payload?.data?.cid;
  if (!cid) throw Object.assign(new Error('Pinata did not return a CID.'), { statusCode: 502 });
  return cid;
}

/** Collects a request body into a Buffer, rejecting once it passes `limit` bytes. */
export function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error(`Image is larger than ${Math.floor(limit / 1024 / 1024)} MB.`), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** Sends a JSON response. */
export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

/** Identifies PNG, JPEG and WebP by their magic bytes, ignoring the declared content type. */
export function sniffImage(buffer) {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (buffer.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  return null;
}
