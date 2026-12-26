import React, { useEffect, useRef, useState } from 'react';
import { Camera, Circle, Square, X, AlertCircle, RotateCcw } from 'lucide-react';

interface CameraCaptureModalProps {
  onClose: () => void;
  onCaptureVideo: (file: File) => void;
  onCapturePhoto: (file: File) => void;
}

export function CameraCaptureModal({
  onClose,
  onCaptureVideo,
  onCapturePhoto,
}: CameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  const [mode, setMode] = useState<'video' | 'photo'>('video');
  const [facing, setFacing] = useState<'user' | 'environment'>('environment');
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);

  async function startStream(targetMode: 'video' | 'photo', targetFacing: 'user' | 'environment') {
    stopStream();
    setError('');
    setReady(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: targetFacing, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: targetMode === 'video',
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setReady(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Camera access denied or unavailable: ${err.message}`
          : 'Camera access is unavailable on this device.'
      );
    }
  }

  function stopStream() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }

  useEffect(() => {
    void startStream(mode, facing);
    return () => stopStream();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, facing]);

  function handleStartRecording() {
    const stream = streamRef.current;
    if (!stream) return;
    chunksRef.current = [];
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
      ? 'video/webm;codecs=vp9,opus'
      : MediaRecorder.isTypeSupported('video/webm')
        ? 'video/webm'
        : '';
    const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    recorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: mime || 'video/webm' });
      if (blob.size > 0) {
        const file = new File([blob], `camera_take_${Date.now()}.webm`, {
          type: blob.type || 'video/webm',
        });
        stopStream();
        onCaptureVideo(file);
        onClose();
      }
    };

    recorder.start(500);
    setRecording(true);
    setElapsedSec(0);
    timerRef.current = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
  }

  function handleStopRecording() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecording(false);
    recorderRef.current?.stop();
  }

  function handleTakePhoto() {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `camera_photo_${Date.now()}.jpg`, { type: 'image/jpeg' });
        stopStream();
        onCapturePhoto(file);
        onClose();
      },
      'image/jpeg',
      0.92
    );
  }

  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const secs = String(elapsedSec % 60).padStart(2, '0');

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#14161B] border border-[#2A2F3B] rounded-2xl overflow-hidden flex flex-col">
        <div className="px-5 h-13 border-b border-[#232834] flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F5F7FA]">
            <Camera className="w-4 h-4 text-[#ECEFF4]" />
            <span>Camera Studio Capture</span>
          </div>
          <button
            type="button"
            onClick={() => {
              stopStream();
              onClose();
            }}
            className="p-1.5 rounded-lg text-[#98A2B3] hover:text-white"
            aria-label="Close camera"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative aspect-video bg-black flex items-center justify-center">
          <video ref={videoRef} muted playsInline autoPlay className="w-full h-full object-cover" />
          {recording && (
            <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-rose-600 text-white text-xs font-mono tabular-nums">
              REC {mins}:{secs}
            </div>
          )}
          {error && (
            <div className="absolute inset-0 bg-black/85 flex items-center justify-center p-6 text-center">
              <div className="max-w-sm space-y-2 text-xs text-rose-300">
                <AlertCircle className="w-6 h-6 mx-auto" />
                <p>{error}</p>
                <p className="text-[#98A2B3]">You can also upload a video or photo file directly from your device gallery.</p>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3 bg-[#101217] border-t border-[#232834]">
          <div className="flex items-center gap-1 p-1 rounded-full bg-[#1C2028]">
            <button
              type="button"
              disabled={recording}
              onClick={() => setMode('video')}
              className={`px-3 py-1 text-xs font-medium rounded-full transition-colors ${
                mode === 'video' ? 'bg-[#ECEFF4] text-[#0F1115]' : 'text-[#98A2B3] hover:text-white'
              }`}
            >
              Video
            </button>
            <button
              type="button"
              disabled={recording}
              onClick={() => setMode('photo')}
              className={`px-3 py-1 text-xs font-medium rounded-full transition-colors ${
                mode === 'photo' ? 'bg-[#ECEFF4] text-[#0F1115]' : 'text-[#98A2B3] hover:text-white'
              }`}
            >
              Photo
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={recording}
              onClick={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-full bg-[#1E222B] text-[#E4E7EC] hover:bg-[#272C37] disabled:opacity-40"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Flip
            </button>

            {mode === 'video' ? (
              recording ? (
                <button
                  type="button"
                  onClick={handleStopRecording}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-full bg-rose-600 text-white hover:bg-rose-500"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop & Edit
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!ready}
                  onClick={handleStartRecording}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-full bg-[#ECEFF4] text-[#0F1115] hover:bg-white disabled:opacity-40"
                >
                  <Circle className="w-3.5 h-3.5 fill-rose-500 text-rose-500" />
                  Start Recording
                </button>
              )
            ) : (
              <button
                type="button"
                disabled={!ready}
                onClick={handleTakePhoto}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-full bg-[#ECEFF4] text-[#0F1115] hover:bg-white disabled:opacity-40"
              >
                <Camera className="w-3.5 h-3.5" />
                Capture Photo
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
