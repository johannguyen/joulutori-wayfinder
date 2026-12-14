import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { required } from '../../dom.ts';
import { errorMessage } from '../../services/http.ts';
import { decodeReceipt, inspectGift } from '../../services/gift-receipt.ts';
import { createQrReader } from '../../services/qr-reader.ts';
import './gifts.css';

type Result = Awaited<ReturnType<typeof inspectGift>>;

function GiftAdmin() {
  const key = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const scanner = useRef<ReturnType<typeof createQrReader> | null>(null);
  const locked = useRef(false);
  const [ticket, setTicket] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function check(receipt: string, redeem: boolean) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);setResult(null);setMessage('');
    try {
      const next = await inspectGift(receipt, key.current?.value.trim() ?? '', redeem);
      setResult(next);
      setMessage(next.status === 'ready' ? 'Ready to redeem.'
        : next.status === 'redeemed' ? 'Redeemed. Hand over the gift.'
        : next.status === 'already-redeemed' ? 'Already redeemed. Do not hand over another gift.'
        : 'Gift QR not found.');
    } catch (error) {
      setMessage(redeem ? 'Redemption wasn’t confirmed. Scan again before handing over a gift.' : errorMessage(error));
    } finally {locked.current = false;setBusy(false);}
  }

  useEffect(() => {
    if (!video.current) return;
    const reader = createQrReader({
      video: video.current,
      cameraPrompt: 'Point the camera at the gift QR.',
      badCodeMessage: 'That is not a gift QR.',
      onCode(code) {
        const receipt = decodeReceipt(code);
        if (!receipt) return false;
        setTicket(receipt);
        void check(receipt, false);
        return true;
      },
      onStatus: setMessage,
    });
    scanner.current = reader;
    return () => {reader.stop();scanner.current = null;};
  }, []);

  function newScan() {setResult(null);setTicket('');setMessage('');}

  return <main className="gift-admin">
    <h1>Gift redemption</h1>
    <label htmlFor="staff-key">Staff key</label>
    <input id="staff-key" ref={key} type="password" autoComplete="off" spellCheck={false} onChange={() => {scanner.current?.stop();newScan();}} disabled={busy}/>
    <button className="gift-action" type="button" disabled={busy} onClick={() => {newScan();void scanner.current?.camera();}}>Scan gift QR</button>
    <video ref={video} muted playsInline hidden aria-label="Gift QR camera"/>
    <label htmlFor="staff-qr">Or choose a QR photo</label>
    <input type="file" id="staff-qr" accept="image/*" disabled={busy}
      onChange={event => {newScan();void scanner.current?.photo(event.target.files?.[0]);event.target.value='';}}/>
    {message && <p role="status">{message}</p>}
    {result && result.status !== 'invalid' && <p><strong>{result.name}</strong><br/>{result.day}</p>}
    {result && <dl className="gift-stock" aria-label="Gift stock">
      <div><dt>Gifts left</dt><dd data-gift-stock="remaining">{result.stock.remaining}</dd></div>
      <div><dt>Reserved for winners</dt><dd data-gift-stock="reserved">{result.stock.reserved}</dd></div>
      <div><dt>Handed out today</dt><dd data-gift-stock="today">{result.stock.redeemedToday}</dd></div>
      <div><dt>Handed out this event</dt><dd data-gift-stock="event">{result.stock.redeemedEvent}</dd></div>
    </dl>}
    {result?.status === 'ready' && <button className="gift-action" type="button" disabled={busy}
      onClick={() => void check(ticket, true)}>Redeem gift</button>}
  </main>;
}

createRoot(required('#gift-admin', HTMLElement)).render(<GiftAdmin />);
