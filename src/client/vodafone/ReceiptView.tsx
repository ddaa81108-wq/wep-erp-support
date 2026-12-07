import { X, Share2, Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { vfApi } from './api.ts';
import { resultImage } from './resultImage.ts';
export function ReceiptView({ item, onClose }: { item: VodafoneRequest; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null),
    [url, setUrl] = useState(''),
    [imageSrc, setImageSrc] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const running = useRef(false);
  useEffect(() => {
    let alive = true,
      objectUrl = '';
    void vfApi
      .receipt(item.id)
      .then(resultImage)
      .then(async (blob) => {
        const preview = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('تعذرت معاينة الوصل.'));
          reader.readAsDataURL(blob);
        });
        if (!alive) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
        setImageSrc(preview);
        setFile(
          new File([blob], 'receipt-' + item.status + '-' + item.id.slice(0, 8) + '.png', {
            type: 'image/png',
          }),
        );
      })
      .catch((e) => {
        if (alive) setMessage(e instanceof Error ? e.message : 'تعذر إنشاء الوصل.');
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item.id, item.status]);
  function save() {
    if (!file || !url) return;
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
  }
  async function share() {
    if (!file || running.current) return;
    // The PNG is prepared before this click, preserving native share activation.
    if (!navigator.share || !navigator.canShare?.({ files: [file] })) {
      save();
      setMessage('مشاركة الصور غير متاحة على هذا الجهاز؛ حُفظت الصورة بدلًا منها.');
      return;
    }
    running.current = true;
    setBusy(true);
    setMessage('');
    try {
      await navigator.share({ files: [file], title: 'وصل الحوالة' });
      setMessage('تم فتح المشاركة؛ اختر التطبيق والمستلم على جهازك.');
    } catch (e) {
      setMessage(
        e instanceof Error && e.name === 'AbortError'
          ? 'أُلغيت المشاركة دون إرسال.'
          : 'تعذرت المشاركة؛ يمكنك حفظ الصورة ومشاركتها يدويًا.',
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="vf-modal" role="dialog" aria-modal="true" aria-label="وصل العملية">
      <section className="vf-panel vf-receipt-view">
        <header>
          <h2>وصل {item.status === 'completed' ? 'النجاح' : 'الإلغاء'}</h2>
          <button
            className="vf-icon-action"
            aria-label="إغلاق"
            title="إغلاق"
            disabled={busy}
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        {url ? (
          <img
            src={imageSrc}
            alt="الوصل المتولد من المنظومة"
            onError={() => setMessage('تعذرت المعاينة؛ يمكنك حفظ الصورة.')}
          />
        ) : (
          <p>جارٍ تجهيز الوصل…</p>
        )}
        <div className="vf-receipt-buttons">
          <button className="vf-primary" disabled={!file || busy} onClick={() => void share()}>
            <Share2 size={18} aria-hidden="true" />
            مشاركة
          </button>
          <button disabled={!file || busy} onClick={save}>
            <Download size={18} aria-hidden="true" />
            حفظ الصورة
          </button>
        </div>
        {message && <p role="status">{message}</p>}
      </section>
    </div>
  );
}
