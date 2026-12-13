import type { VodafoneReceipt } from '../../shared/vodafone.ts';
/** Plain system acknowledgement; never an imitation of a wallet provider's receipt. */
export async function resultImage(
  data: VodafoneReceipt,
  partNumber?: { number: number; count: number },
): Promise<Blob> {
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  // Export at the design resolution so numbers remain legible when shared or zoomed.
  const scale = 1;
  const measure = canvas.getContext('2d');
  if (!measure) throw new Error('تعذر إنشاء الصورة.');
  measure.font = '700 30px Cairo,Arial';
  const reasonLines: string[] = [];
  let line = '';
  for (const character of data.reason || 'لم تتم العملية') {
    if (line && measure.measureText(line + character).width > 750) {
      reasonLines.push(line);
      line = '';
    }
    line += character;
  }
  if (line) reasonLines.push(line);
  const extra =
    data.status === 'cancelled'
      ? Math.max(0, reasonLines.length - 1) * 38
      : Math.max(0, (data.senders?.length ?? 1) - 1) * 180;
  const baseHeight = 1500 + extra;
  canvas.width = 900;
  canvas.height = 1500 + Math.ceil(extra * scale);
  const height = canvas.height / scale,
    vertical = height / baseHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('تعذر إنشاء الصورة على هذا الجهاز.');
  ctx.scale(scale, scale);
  const text = (value: string, x: number, y: number, max = 900) => ctx.fillText(value, x, y * vertical, max);
  const success = data.status === 'completed',
    color = success ? '#167046' : '#b4323b';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 900, height);
  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  ctx.fillStyle = success ? '#e5f4ec' : '#fcebed';
  ctx.beginPath();
  ctx.arc(450, 85 * vertical, 49, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (success) {
    ctx.moveTo(427, 84 * vertical);
    ctx.lineTo(444, 101 * vertical);
    ctx.lineTo(475, 69 * vertical);
  } else {
    ctx.moveTo(433, 68 * vertical);
    ctx.lineTo(467, 102 * vertical);
    ctx.moveTo(467, 68 * vertical);
    ctx.lineTo(433, 102 * vertical);
  }
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.font = '800 56px Cairo,Arial';
  text(success ? 'تم التحويل بنجاح' : 'تعذّر تنفيذ التحويل', 450, 205, 790);
  if (partNumber) {
    ctx.fillStyle = '#536170';
    ctx.font = '600 30px Cairo,Arial';
    text(`الدفعة ${partNumber.number} من ${partNumber.count}`, 450, 260);
  }
  const rows: [string, string][] = [
    ['رقم المستلم', data.recipientPhone],
    ['المبلغ', new Intl.NumberFormat('en-US').format(data.amountEgp)],
  ];
  const senderLabel = (phone: string) => {
    if (/^01[0125]\d\*{4}\d{3}$/.test(phone)) return phone;
    const tail = phone.length >= 11 ? phone.slice(-4) : phone;
    return `01${'•'.repeat(5)}${tail}`;
  };
  if (success && data.senders?.length) {
    for (const sender of data.senders)
      rows.push(['رقم المرسل · ' + sender.amountEgp, senderLabel(sender.phone)]);
  } else if (success)
    rows.push([
      'رقم المرسل',
      data.senderPhone ? senderLabel(data.senderPhone) : 'غير مسجل في العملية السابقة',
    ]);
  if (!success) rows.push(['سبب الإلغاء', data.reason || 'لم تتم العملية']);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Tripoli',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(data.completedAt));
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  rows.push(['التاريخ', `${part('year')}/${part('month')}/${part('day')}`]);
  rows.push(['الوقت', `${part('hour')}:${part('minute')}:${part('second')}`]);
  rows.push(['الرقم المرجعي', data.id.length > 6 ? `…${data.id.slice(-6)}` : data.id]);
  let y = 345;
  for (const [label, value] of rows) {
    ctx.direction = 'rtl';
    ctx.fillStyle = '#697585';
    ctx.font = '500 29px Cairo,Arial';
    text(label, 450, y);
    ctx.fillStyle = '#172b40';
    ctx.font =
      label === 'سبب الإلغاء'
        ? '700 30px Cairo,Arial'
        : label === 'المبلغ'
          ? '800 64px Cairo,Arial'
          : '700 42px Cairo,Arial';
    ctx.direction = /[\u0600-\u06ff]/.test(value) ? 'rtl' : 'ltr';
    const rowExtra = label === 'سبب الإلغاء' ? extra : 0;
    if (label === 'سبب الإلغاء') {
      reasonLines.forEach((line, index) => text(line, 450, y + 55 + index * 38, 760));
    } else text(value, 450, y + (label === 'المبلغ' ? 75 : 55), 760);
    const divider = y + (label === 'المبلغ' ? 105 : 85) + rowExtra;
    ctx.strokeStyle = '#e5dcc8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(90, divider * vertical);
    ctx.lineTo(810, divider * vertical);
    ctx.stroke();
    y += 180 + rowExtra;
  }
  ctx.fillStyle = '#536170';
  ctx.direction = 'rtl';
  ctx.font = '600 30px Cairo,Arial';
  text('ثقة العميل وأمانه هي أولوية شركة vip', 450, baseHeight - 70, 770);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('تعذر إنشاء الصورة.'))), 'image/png'),
  );
}
