import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';

// Exercise the actual shared React hooks with a controlled browser clock.
const bundle = await build({
  stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
    import React, {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {useOperationMessage,useSuccessNotice} from './src/client/components/useSuccessFeedback.ts';
    function Probe(){
      const [text,setText]=useOperationMessage();
      const [notice,setNotice]=useSuccessNotice();
      const [hint,setHint]=useOperationMessage('تعليمات ثابتة');
      return <section>
        <output id="message">{text}</output><output id="notice">{notice?.text ?? ''}</output><output id="hint">{hint}</output>
        <button onClick={()=>{setText('تم الحفظ','success');setNotice({kind:'success',text:'نجاح'});setHint('تم اعتماد السعر','success')}}>success</button>
        <button onClick={()=>{setText('تعذر تأكيد الحفظ');setNotice({kind:'error',text:'خطأ'});setHint('تعذر حفظ السعر')}}>error</button>
        <button onClick={()=>{setText('');setNotice(null)}}>clear</button>
      </section>;
    }
    function Harness(){const [show,setShow]=useState(true);return <><button onClick={()=>setShow(v=>!v)}>toggle</button>{show&&<Probe/>}</>}
    createRoot(document.getElementById('root')).render(<Harness/>);
  ` },
  bundle: true, write: false, format: 'iife', platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install();
  await page.setContent('<html lang="ar"><meta charset="utf-8"><div id="root"></div></html>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const success = page.getByRole('button', { name: 'success', exact: true });
  await success.click();
  await expect(page.locator('#message')).toHaveText('تم الحفظ');
  await page.clock.runFor(3500);
  await expect(page.locator('#message')).toHaveText('تم الحفظ');
  await page.clock.runFor(600);
  await expect(page.locator('#message')).toBeEmpty();
  await expect(page.locator('#notice')).toBeEmpty();
  await expect(page.locator('#hint')).toHaveText('تعليمات ثابتة');
  // An identical success is a new operation and receives its own full duration.
  await success.click(); await expect(page.locator('#message')).toHaveText('تم الحفظ');
  await page.clock.runFor(3000);
  await success.click();
  await page.clock.runFor(1500);
  await expect(page.locator('#message')).toHaveText('تم الحفظ');
  await page.clock.runFor(2600);
  await expect(page.locator('#message')).toBeEmpty();
  // A previous timer cannot clear an error or a manual dismissal.
  await success.click(); await expect(page.locator('#notice')).toHaveText('نجاح');
  await page.clock.runFor(1000);
  await page.getByRole('button', { name: 'error', exact: true }).click();
  await page.clock.runFor(6000);
  await expect(page.locator('#message')).toHaveText('تعذر تأكيد الحفظ');
  await expect(page.locator('#notice')).toHaveText('خطأ');
  await expect(page.locator('#hint')).toHaveText('تعذر حفظ السعر');
  await page.getByRole('button', { name: 'clear', exact: true }).click();
  await expect(page.locator('#message')).toBeEmpty();
  await success.click(); await expect(page.locator('#message')).toHaveText('تم الحفظ');
  await page.getByRole('button', { name: 'toggle', exact: true }).click();
  await page.clock.runFor(5000);
  await page.getByRole('button', { name: 'toggle', exact: true }).click();
  await expect(page.locator('#message')).toBeEmpty();
  await expect(page.locator('#hint')).toHaveText('تعليمات ثابتة');
  assert.deepEqual(errors, []);
  console.log('PASS: success expires after 4 seconds; repeated success resets its timer; errors persist; newer errors survive older timers; initial guidance returns; unmount cleans timers. No company data or production requests.');
} finally { await browser.close(); }
