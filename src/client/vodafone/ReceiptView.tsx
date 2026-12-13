import { X, Share2, Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { VodafoneReceipt, VodafoneRequest } from '../../shared/vodafone.ts';
import { vfApi } from './api.ts';
import { resultImage } from './resultImage.ts';
type ReceiptRequest = Pick<VodafoneRequest, 'id' | 'status'>;
export function ReceiptView({ item, onClose }: { item: ReceiptRequest; onClose: () => void }) {
  const [receipt, setReceipt] = useState<VodafoneReceipt | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(0);
  useEffect(() => {
    let active = true;
    void vfApi.receipt(item.id).then(
      (data) => {
        if (active) setReceipt(data);
      },
      (failure: unknown) => {
        if (active) setError(failure instanceof Error ? failure.message : 'تعذر تحميل الوصل.');
      },
    );
    return () => {
      active = false;
    };
  }, [item.id]);
  const count = receipt?.senders?.length ?? 0;
  return (
    <ReceiptDialog
      key={`${item.id}:${selected}`}
      item={item}
      receipt={receipt}
      error={error}
      selected={selected}
      count={count}
      onSelect={setSelected}
      onClose={onClose}
    />
  );
}

function ReceiptDialog({
  item,
  receipt,
  error,
  selected,
  count,
  onSelect,
  onClose,
}: {
  item: ReceiptRequest;
  receipt: VodafoneReceipt | null;
  error: string;
  selected: number;
  count: number;
  onSelect: (index: number) => void;
  onClose: () => void;
}) {
  const [file, setFile] = useState<File | null>(null),
    [url, setUrl] = useState(''),
    [imageSrc, setImageSrc] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const running = useRef(false);
  useEffect(() => {
    if (!receipt) return;
    const sender = receipt.senders?.[selected];
    const part =
      count > 1 && sender
        ? { ...receipt, amountEgp: sender.amountEgp, senderPhone: sender.phone, senders: undefined }
        : receipt;
    let alive = true,
      objectUrl = '';
    void resultImage(part, count > 1 ? { number: selected + 1, count } : undefined)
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
          new File(
            [blob],
            `receipt-${item.status}-${item.id.slice(0, 8)}${count > 1 ? `-part-${selected + 1}` : ''}.png`,
            {
              type: 'image/png',
            },
          ),
        );
      })
      .catch((e) => {
        if (alive) setMessage(e instanceof Error ? e.message : 'تعذر إنشاء الوصل.');
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [receipt, count, selected, item.id, item.status]);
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
          <h2>
            {count > 1
              ? `وصل الدفعة ${selected + 1} من ${count}`
              : `وصل ${item.status === 'completed' ? 'النجاح' : 'الإلغاء'}`}
          </h2>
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
        {count > 1 && (
          <div
            className="vf-receipt-buttons vf-receipt-parts"
            role="group"
            aria-label={`الوصولات (${count})`}
          >
            {receipt?.senders?.map((sender, index) => (
              <button
                type="button"
                key={index}
                aria-pressed={selected === index}
                disabled={busy}
                onClick={() => onSelect(index)}
              >
                الدفعة {index + 1} · {sender.amountEgp.toLocaleString('en-US')}
              </button>
            ))}
          </div>
        )}
        {url ? (
          <img
            src={imageSrc}
            alt="الوصل المتولد من المنظومة"
            onError={() => setMessage('تعذرت المعاينة؛ يمكنك حفظ الصورة.')}
          />
        ) : error || message ? null : (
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
        {(error || message) && <p role="status">{error || message}</p>}
      </section>
    </div>
  );
}
