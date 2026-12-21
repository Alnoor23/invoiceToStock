import { looksLikeAtQr } from '@invoice-to-stock/shared';
import { useEffect, useRef, useState } from 'react';
import { Dialog } from '../../components/Dialog';

/** The camera needs a secure page (HTTPS, or localhost). Taking a photo works everywhere. */
export const canScanLive = (): boolean =>
  typeof window !== 'undefined' && window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === 'function';

type Phase = 'starting' | 'scanning' | 'problem';

function describeCameraError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'The camera is blocked. Allow camera access for this site in your browser, then try again. You can still take a photo instead.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found on this device. You can choose a picture instead.';
  if (name === 'NotReadableError') return 'The camera is being used by another app. Close it and try again.';
  return 'The camera could not be started. You can take a photo instead.';
}

/**
 * Reads the invoice's QR code live from the camera. Everything runs in the browser: the decoder is a small WebAssembly
 * file served by this app, so nothing is sent anywhere until a code is found.
 */
export function LiveScanner({ onCode, onClose }: { onCode: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [phase, setPhase] = useState<Phase>('starting');
  const [message, setMessage] = useState('Starting the camera…');
  // The latest callback, so the scanning loop does not restart when the parent re-renders.
  const found = useRef(onCode);
  found.current = onCode;

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let stream: MediaStream | null = null;

    const stop = () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      if (video.current) video.current.srcObject = null;
    };

    void (async () => {
      try {
        const [{ BarcodeDetector, prepareZXingModule }, wasm] = await Promise.all([
          import('barcode-detector/ponyfill'),
          import('zxing-wasm/reader/zxing_reader.wasm?url'),
        ]);
        // Use the decoder file that ships with the app instead of the default download from a public CDN.
        prepareZXingModule({
          overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasm.default : prefix + path) },
        });
        const detector = new BarcodeDetector({ formats: ['qr_code'] });

        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (stopped) return stop();
        const element = video.current;
        if (!element) return stop();
        element.srcObject = stream;
        await element.play();
        setPhase('scanning');
        setMessage('Point the camera at the QR code on the invoice.');

        const look = async () => {
          if (stopped) return;
          try {
            if (element.readyState >= 2) {
              const codes = await detector.detect(element);
              const invoice = codes.find((code) => looksLikeAtQr(code.rawValue));
              if (invoice) {
                stop();
                found.current(invoice.rawValue);
                return;
              }
              if (codes.length > 0) setMessage('That QR code is not a Portuguese invoice code. Look for the one printed on the invoice itself.');
            }
          } catch {
            // One frame that cannot be read is normal; the next one usually can.
          }
          timer = window.setTimeout(() => void look(), 200);
        };
        void look();
      } catch (error) {
        stop();
        setPhase('problem');
        setMessage(describeCameraError(error));
      }
    })();

    return stop;
  }, []);

  return (
    <Dialog title="Scan the invoice QR code" onClose={onClose}>
      <div className="viewfinder" data-phase={phase}>
        {/* The picture is for the eyes; the status text below tells everyone else what is happening. */}
        <video ref={video} playsInline muted aria-hidden="true" />
        {phase === 'scanning' && <span className="viewfinder-frame" aria-hidden="true" />}
      </div>
      <p className="viewfinder-status" role="status">
        {message}
      </p>
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          {phase === 'problem' ? 'Close' : 'Cancel'}
        </button>
      </div>
    </Dialog>
  );
}
