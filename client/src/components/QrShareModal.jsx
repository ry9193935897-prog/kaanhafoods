import React, { useEffect, useState } from 'react';
import { X, Download, QrCode } from 'lucide-react';
import { api } from '../api.js';

export default function QrShareModal({ open, onClose, t, initialTable = 'Takeaway' }) {
  const [table, setTable] = useState(initialTable || 'Takeaway');
  const [qrData, setQrData] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    api
      .getPublicQr(table)
      .then((res) => {
        if (!cancelled) setQrData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, table]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl border border-orange-100 relative">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-full hover:bg-orange-50 text-[#3B1F0E] cursor-pointer"
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 text-orange-600 font-bold text-sm mb-1">
          <QrCode className="w-4 h-4" />
          <span>Kaanhafoods</span>
        </div>
        <h3 className="text-xl font-extrabold text-[#3B1F0E]">{t.scanQrTitle}</h3>
        <p className="text-xs text-[#6B4A35] mt-1">{t.scanQrSub}</p>

        <div className="mt-4">
          <label className="block text-xs font-semibold text-[#3B1F0E] mb-1">
            {t.tableLabelPrefix}
          </label>
          <div className="flex gap-1.5 flex-wrap">
            {['Takeaway', 'Counter', 'Table-1', 'Table-2', 'Table-3'].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setTable(preset)}
                className={`px-2.5 py-1 rounded-full text-xs font-semibold border cursor-pointer transition ${
                  table === preset
                    ? 'bg-orange-600 text-white border-orange-600'
                    : 'bg-orange-50 text-[#3B1F0E] border-orange-200 hover:bg-orange-100'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5 flex flex-col items-center justify-center bg-[#FFFBF7] rounded-2xl p-4 border border-orange-100">
          {loading || !qrData ? (
            <div className="w-52 h-52 flex items-center justify-center text-sm text-[#6B4A35]">
              Generating QR...
            </div>
          ) : (
            <>
              <img
                src={qrData.dataUrl}
                alt={`Kaanhafoods ${table} QR Code`}
                className="w-52 h-52 rounded-xl border border-orange-200 bg-white p-2"
              />
              <span className="mt-2 text-xs font-bold text-[#3B1F0E]">{table}</span>
              <span className="text-[10px] text-[#6B4A35] break-all text-center mt-0.5">
                {qrData.url}
              </span>
            </>
          )}
        </div>

        {qrData && (
          <a
            href={qrData.dataUrl}
            download={`kaanhafoods-${table.toLowerCase()}-qr.png`}
            className="mt-4 w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#3B1F0E] hover:bg-[#2A1508] text-white font-semibold text-sm transition"
          >
            <Download className="w-4 h-4" />
            <span>{t.downloadQr}</span>
          </a>
        )}
      </div>
    </div>
  );
}
