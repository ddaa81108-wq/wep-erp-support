import { badRequest } from '../http/errors.ts';
import { createHash } from 'node:crypto';
export const VF_PROOF_LIMIT = 5 * 1024 * 1024;
export function proofImage(value: unknown) {
  if (typeof value !== 'string' || value.length > Math.ceil(VF_PROOF_LIMIT / 3) * 4 || !value.length)
    throw badRequest('VF_PROOF', 'اختر صورة PNG أو JPEG لا تزيد عن 5 ميجابايت.');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value || bytes.length > VF_PROOF_LIMIT)
    throw badRequest('VF_PROOF', 'الصورة غير صالحة.');
  let mime = '',
    width = 0,
    height = 0;
  if (
    bytes.length >= 33 &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    bytes.toString('ascii', 12, 16) === 'IHDR'
  ) {
    mime = 'image/png';
    width = bytes.readUInt32BE(16);
    height = bytes.readUInt32BE(20);
  } else if (
    bytes.length > 4 &&
    bytes[0] === 255 &&
    bytes[1] === 216 &&
    bytes[bytes.length - 2] === 255 &&
    bytes[bytes.length - 1] === 217
  ) {
    let offset = 2;
    while (offset + 4 < bytes.length) {
      if (bytes[offset++] !== 255) break;
      let marker = bytes[offset++];
      while (marker === 255 && offset < bytes.length) marker = bytes[offset++];
      if (marker === 217 || marker === 218) break;
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) && length >= 7) {
        height = bytes.readUInt16BE(offset + 3);
        width = bytes.readUInt16BE(offset + 5);
        mime = 'image/jpeg';
        break;
      }
      offset += length;
    }
  }
  if (!mime || width < 1 || height < 1 || width > 12000 || height > 12000 || width * height > 32000000)
    throw badRequest('VF_PROOF', 'صيغة الصورة أو أبعادها غير مسموحة.');
  return { bytes, mime, sha256: createHash('sha256').update(bytes).digest('hex') };
}
