import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import type { TrailGift } from '../../models/trail.ts';
import { receiptText } from '../../services/gift-receipt.ts';
import '../gifts/gifts.css';

export function PrizeReceipt({ gift, close }: { gift: TrailGift; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [qr, setQr] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(receiptText(gift.receipt), { width: 400, margin: 4, errorCorrectionLevel: 'M' })
      .then(url => { if (active) setQr(url); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [gift.receipt]);
  return <dialog ref={dialog} onClose={close} className="prize-receipt" aria-labelledby="prize-name">
    <h2 id="prize-name">{gift.name}</h2>
    <p>{gift.day}</p>
    {qr && <><img src={qr} alt="Gift redemption QR" /><a className="gift-action" href={qr} download="joulutori-gift.png">Save QR</a></>}
    {failed && <p role="alert">Could not generate the QR. Close it and try again.</p>}
    <form method="dialog"><button className="gift-action" type="submit">Close</button></form>
  </dialog>;
}
