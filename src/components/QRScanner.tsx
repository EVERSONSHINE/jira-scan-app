'use client';
import { useEffect, useState } from 'react';

interface Props {
  onScan: (result: string) => void;
  onClose: () => void;
}

export default function QRScanner({ onScan, onClose }: Props) {
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    let stop: (() => Promise<void>) | undefined;
    async function start() {
      try {
        const { Html5Qrcode } = await import('html5-qrcode');
        if (!active) return;

        const scanner = new Html5Qrcode('qr-reader');


        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 260, height: 260 } },
          (text: string) => {
            if (active) onScan(text);
          },
          () => { /* ignore scan errors */ },
        );
        if (active) stop = () => scanner.stop();
        else await scanner.stop();
      } catch {
        if (active) setError('Não foi possível abrir a câmera. Confira a permissão do navegador ou digite o código do quadro.');
      }
    }

    start();

    return () => {
      active = false;
      void stop?.().catch(() => {});
    };
  }, [onScan]);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex flex-col items-center justify-center p-4">
      <div className="bg-white rounded-[5px] w-full max-w-sm overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 bg-[#120c30]">
          <span className="text-white font-semibold">Ler etiqueta</span>
          <button
            aria-label="Fechar câmera" onClick={onClose}
            className="text-white text-2xl leading-none hover:text-[#cecbd6]"
          >
            ×
          </button>
        </div>
        {error ? (
          <div className="p-6 text-red-600 text-sm">{error}</div>
        ) : (
          <div id="qr-reader" className="w-full" />
        )}
      </div>
    </div>
  );
}

