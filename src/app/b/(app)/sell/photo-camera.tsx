"use client";

/**
 * «Фото» of «Продать»: the camera inside the app, as the barcode scanner's
 * (scan-engine.ts: the same lens, focus and torch, no decoders).
 *
 * It used to open the phone's own camera app. Android may drop a page from
 * memory while another app is on screen, and the picture then came back to a
 * page that no longer knew about it: nothing was sent and nothing was said
 * (Dim's phone, 27.12.2026). Here the page never leaves the screen. The
 * phone's camera stays as the way out when this one is not allowed.
 */
import { useEffect, useRef, useState } from "react";
import { useB } from "../../lang";
import { Ic } from "./icons";
import { ScanEngine, type ScanState } from "./scan-engine";
import { TORCH } from "./scanner";

export function PhotoCamera({ onShot, onPhoneCamera, onGallery, onClose }: { onShot: (dataUrl: string) => void; onPhoneCamera: () => void; onGallery: () => void; onClose: () => void }) {
  const B = useB();
  const S = B.sell;
  const video = useRef<HTMLVideoElement>(null);
  const engine = useRef<ScanEngine | null>(null);
  const [st, setSt] = useState<ScanState>({ engine: "", torchOk: false, torchOn: false, error: null });
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const e = new ScanEngine(v, { onCode: () => {}, onState: setSt }, { decode: false });
    engine.current = e;
    e.start();
    const onVisible = () => {
      if (document.hidden) {
        setReady(false);
        e.pause();
      } else if (e.live) e.start();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      e.stop();
      engine.current = null;
    };
  }, []);

  const shoot = () => {
    const shot = engine.current?.snap();
    if (shot) onShot(shot);
  };

  return (
    <div className="bx-scan" role="dialog" aria-label={S.photoAim}>
      <div className="bx-scan-box">
        <video ref={video} className="bx-scan-video" muted playsInline autoPlay onLoadedData={() => setReady(true)} />
        <button type="button" className="bx-scan-close" aria-label={B.close} onClick={onClose}>
          <Ic name="x" size={20} />
        </button>
        {st.torchOk && (
          <button type="button" className="bx-scan-torch" aria-label={S.torch} aria-pressed={st.torchOn} onClick={() => engine.current?.setTorch(!st.torchOn)}>
            {TORCH}
          </button>
        )}
      </div>
      <div className="bx-scan-bar bx-cam-bar">
        {st.error ? (
          <>
            <p className="is-err" role="alert">
              {S.photoNoCamera}
            </p>
            <button type="button" className="adm-btn adm-btn-lime" onClick={onPhoneCamera}>
              <Ic name="cam" size={18} />
              {S.photoPhoneCam}
            </button>
          </>
        ) : (
          <>
            <p>{S.photoAim}</p>
            <button type="button" className="bx-shutter" aria-label={S.photoShoot} disabled={!ready} onClick={shoot} />
          </>
        )}
        <button type="button" className="bx-lnk" onClick={onGallery}>
          {S.gallery}
        </button>
      </div>
    </div>
  );
}
