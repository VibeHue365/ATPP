import React, { useEffect, useRef, useState } from 'react';

interface SecureIdentityCanvasProps {
  blob: Blob | null;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Renders a sensitive identity image directly onto an HTML5 Canvas via
 * `createImageBitmap(blob)` without ever calling `URL.createObjectURL` or
 * placing a `blob:` / `data:` URL in the DOM. Immediately clears the canvas
 * buffer when hidden or unmounted.
 */
export const SecureIdentityCanvas: React.FC<SecureIdentityCanvasProps> = ({
  blob,
  alt,
  className,
  style,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [renderFailed, setRenderFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const wipeCanvas = () => {
      try {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
        canvas.width = 0;
        canvas.height = 0;
      } catch {
        // Ignore jsdom / detached canvas cleanup errors
      }
    };

    if (!blob) {
      wipeCanvas();
      return;
    }

    let cancelled = false;
    setRenderFailed(false);

    const draw = async () => {
      try {
        if (typeof createImageBitmap !== 'function') {
          throw new Error('createImageBitmap unavailable');
        }
        const bitmap = await createImageBitmap(blob);
        if (cancelled) {
          bitmap.close();
          return;
        }
        try {
          const maxDim = 1280;
          const scale = Math.min(
            1,
            maxDim / Math.max(bitmap.width || 1, bitmap.height || 1),
          );
          const drawW = Math.max(1, Math.round(bitmap.width * scale));
          const drawH = Math.max(1, Math.round(bitmap.height * scale));
          canvas.width = drawW;
          canvas.height = drawH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            throw new Error('2D context unavailable');
          }
          ctx.clearRect(0, 0, drawW, drawH);
          ctx.drawImage(bitmap, 0, 0, drawW, drawH);
        } finally {
          bitmap.close();
        }
      } catch {
        if (!cancelled) {
          wipeCanvas();
          setRenderFailed(true);
        }
      }
    };

    void draw();

    return () => {
      cancelled = true;
      wipeCanvas();
    };
  }, [blob]);

  const blockAction = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  if (renderFailed) {
    return (
      <div
        role="alert"
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#CBD5E1',
          fontSize: 12,
          padding: 12,
          textAlign: 'center',
        }}
      >
        Không thể hiển thị ảnh CCCD bảo mật trên trình duyệt này.
      </div>
    );
  }

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        ...style,
      }}
      onContextMenu={blockAction}
      onDragStart={blockAction}
      draggable={false}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={alt}
        className={className}
        draggable={false}
        onContextMenu={blockAction}
        onDragStart={blockAction}
        style={{
          maxWidth: '100%',
          maxHeight: '100%',
          width: 'auto',
          height: 'auto',
          objectFit: 'contain',
          display: 'block',
          pointerEvents: 'none',
          userSelect: 'none',
        }}
      />
      <div
        aria-hidden="true"
        onContextMenu={blockAction}
        onDragStart={blockAction}
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 2,
          background: 'transparent',
        }}
      />
    </div>
  );
};
