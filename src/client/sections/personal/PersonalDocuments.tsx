import { useEffect, useRef, useState } from 'react';
import { uiText } from '../../i18n/language.ts';
import type { PersonalVaultController } from './usePersonalVault.ts';
import { savePrivateFile } from './personalFormat.ts';

export function PersonalDocuments({ vault }: { vault: PersonalVaultController }) {
  const [error, setError] = useState(''),
    [working, setWorking] = useState(false);
  const [preview, setPreview] = useState('');
  const imageReader = useRef<FileReader | null>(null);
  const requestId = useRef(crypto.randomUUID()),
    guard = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      imageReader.current?.abort();
    };
  }, []);
  const data = vault.data!;
  return (
    <section className="pv-panel pv-doc-panel">
      <h3>{uiText('الصور والمستندات الخاصة')}</h3>
      <p>
        {uiText('حتى 5 ميجابايت للملف، و250 ميجابايت للمكتبة. المرفقات مشفّرة ومستقلة عن ملفات المنظومة.')}
      </p>
      <form
        className="pv-doc-form"
        onChange={() => {
          requestId.current = crypto.randomUUID();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (guard.current || vault.busy) return;
          const form = event.currentTarget,
            fields = new FormData(form),
            file = fields.get('file');
          if (!(file instanceof File) || !file.size || file.size > 5 * 1024 * 1024) {
            setError(uiText('اختر ملفًا لا يزيد عن 5 ميجابايت.'));
            return;
          }
          guard.current = true;
          setWorking(true);
          setError('');
          void (async () => {
            const bytes = new Uint8Array(await file.arrayBuffer());
            let binary = '';
            for (let offset = 0; offset < bytes.length; offset += 8192)
              binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
            bytes.fill(0);
            if (!alive.current) return;
            const ok = await vault.command('documents', {
              requestId: requestId.current,
              name: file.name,
              entryId: fields.get('entryId'),
              base64: btoa(binary),
            });
            if (ok && alive.current) {
              form.reset();
              requestId.current = crypto.randomUUID();
            }
          })()
            .catch((cause) => {
              if (alive.current) setError(cause instanceof Error ? cause.message : uiText('تعذر رفع الملف.'));
            })
            .finally(() => {
              guard.current = false;
              if (alive.current) setWorking(false);
            });
        }}
      >
        <label>
          {uiText('ملف خاص')}
          <input name="file" type="file" accept=".jpg,.jpeg,.png,.webp,.pdf,.docx,.txt" required />
        </label>
        <label>
          {uiText('ربط بمعاملة — اختياري')}
          <select name="entryId">
            <option value="">{uiText('مستند مستقل')}</option>
            {data.entries.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.reason.slice(0, 60)}
              </option>
            ))}
          </select>
        </label>
        <button disabled={vault.busy || working}>{uiText('رفع الملف')}</button>
      </form>
      {error && <p role="alert">{error}</p>}
      <div className="pv-documents">
        {data.documents.map((file) => (
          <article key={file.id}>
            <div>
              <strong>{file.name}</strong>
              <small>
                {Math.ceil(file.size / 1024)} KB ·{' '}
                {new Date(file.createdAt).toLocaleDateString('ar-LY', { timeZone: 'Africa/Tripoli' })}
              </small>
            </div>
            <div className="pv-actions">
              {file.mime.startsWith('image/') && (
                <button
                  disabled={working}
                  onClick={() => {
                    setWorking(true);
                    void vault
                      .document(file.id)
                      .then((blob) => {
                        if (!alive.current) return;
                        // Existing CSP allows data images. Keep this preview in component memory only.
                        const reader = new FileReader();
                        imageReader.current = reader;
                        reader.onload = () => {
                          if (alive.current) setPreview(String(reader.result));
                          imageReader.current = null;
                        };
                        reader.readAsDataURL(blob);
                      })
                      .catch((cause) => {
                        if (alive.current) setError(String(cause));
                      })
                      .finally(() => {
                        if (alive.current) setWorking(false);
                      });
                  }}
                >
                  {uiText('معاينة')}
                </button>
              )}
              <button
                disabled={working}
                onClick={() => {
                  setWorking(true);
                  void vault
                    .document(file.id)
                    .then((blob) => {
                      if (alive.current) savePrivateFile(blob, file.name);
                    })
                    .catch((cause) => {
                      if (alive.current) setError(String(cause));
                    })
                    .finally(() => {
                      if (alive.current) setWorking(false);
                    });
                }}
              >
                {uiText('تنزيل')}
              </button>
            </div>
          </article>
        ))}
      </div>
      {preview && (
        <div className="pv-image">
          <button onClick={() => setPreview('')}>{uiText('إغلاق المعاينة')}</button>
          <img src={preview} alt={uiText('صورة خاصة')} />
        </div>
      )}
    </section>
  );
}
