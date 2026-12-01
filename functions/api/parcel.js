import { limits, MiB, tokenPattern } from '../../src/lib/parcel-limits.js';

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (data, status = 200) => Response.json(data, { status, headers });
const fail = (error, status) => json({ error }, status);
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const parcelKey = async token => 'parcel/' + hex(new Uint8Array(
  await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)),
));

async function boundedBody(request, max) {
  if (Number(request.headers.get('Content-Length')) > max) throw new RangeError();
  const reader = request.body?.getReader();
  const chunks = [];
  let length = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > max) {
      await reader.cancel();
      throw new RangeError();
    }
    chunks.push(value);
  }
  return new Response(new Blob(chunks), {
    headers: { 'Content-Type': request.headers.get('Content-Type') || 'text/plain' },
  });
}

async function storeParcel(bucket, form) {
  const textPart = form.get('text');
  const files = form.getAll('files');
  if (typeof textPart === 'string' || files.some(file => typeof file === 'string')) {
    return fail('上传内容格式无效。', 400);
  }
  const textBytes = textPart?.size ?? 0;
  if (!textBytes && !files.length) return fail('请填写文本或添加文件。', 400);
  if (textBytes > limits.text || files.length > limits.count ||
      files.some(file => file.size > limits.file) ||
      textBytes + files.reduce((total, file) => total + file.size, 0) > limits.total) {
    return fail('超出大小或数量限制。', 413);
  }
  const text = textPart ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(await textPart.arrayBuffer()) : '';
  const token = hex(crypto.getRandomValues(new Uint8Array(16)));
  const key = await parcelKey(token);
  const expiresAt = Date.now() + 60 * 60 * 1000;
  const entries = files.map((file, index) => ({
    index, name: file.name.replace(/[\u0000-\u001f\u007f/\\]/g, '_').slice(0, 180) || '附件',
    size: file.size,
  }));
  const written = [];
  try {
    for (const { index } of entries) {
      const fileKey = key + '/' + index;
      written.push(fileKey);
      await bucket.put(fileKey, files[index]);
    }
    await bucket.put(key, JSON.stringify({ text, files: entries, expiresAt }));
  } catch (error) {
    await Promise.allSettled([...written, key].map(item => bucket.delete(item)));
    throw error;
  }
  return json({ token, expiresAt }, 201);
}

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { ...headers, Allow: 'POST' } });
  }
  const url = new URL(request.url);
  if (url.hostname.endsWith('.pages.dev')) return fail('请使用 veihi.uk 存取内容。', 403);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return fail('请求来源无效。', 403);
  const bucket = env.PARCELS;
  if (!bucket) return fail('取件服务尚未配置。', 503);
  const type = request.headers.get('Content-Type') || '';
  try {
    if (type.startsWith('multipart/form-data;')) {
      const body = await boundedBody(request, limits.total + MiB);
      const form = await body.formData().catch(() => null);
      return form ? await storeParcel(bucket, form) : fail('上传格式无效。', 400);
    }
    if (!type.startsWith('application/json')) return fail('请求格式无效。', 415);
    const body = await boundedBody(request, 1024);
    const query = await body.json().catch(() => null);
    if (typeof query?.token !== 'string' || !tokenPattern.test(query.token)) {
      return fail('请输入有效的取件码。', 400);
    }
    const key = await parcelKey(query.token);
    const object = await bucket.get(key);
    const parcel = object && await object.json();
    if (!parcel || parcel.expiresAt <= Date.now()) return fail('取件码不存在或已过期。', 404);
    if (query.file === undefined) return json(parcel);
    const entry = parcel.files.find(file => file.index === query.file);
    const attachment = entry && await bucket.get(key + '/' + entry.index);
    if (!attachment) return fail('附件不可用。', 404);
    return new Response(attachment.body, {
      headers: {
        ...headers,
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment',
        'Content-Length': String(attachment.size),
      },
    });
  } catch (error) {
    if (error instanceof RangeError) return fail('请求内容过大。', 413);
    return fail('存储服务暂时不可用，请稍后重试。', 503);
  }
}
