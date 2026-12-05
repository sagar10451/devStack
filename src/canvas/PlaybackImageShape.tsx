import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import { getUncroppedSize, HTMLContainer, ImageShapeUtil, useEditor, useValue } from 'tldraw';
import type { TLImageShape } from 'tldraw';

export const WarmedPlaybackImages = createContext<ReadonlyMap<string, HTMLImageElement> | undefined>(undefined);

function PlaybackImage({ shape, image }: { shape: TLImageShape; image: HTMLImageElement }) {
  const container = useRef<HTMLDivElement>(null);
  const { w, h, crop, flipX, flipY, altText } = shape.props;
  const size = getUncroppedSize(shape.props, crop);
  useLayoutEffect(() => {
    const target = container.current;
    if (!target) return;
    image.alt = altText;
    image.style.transform = flipX || flipY ? `scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})` : '';
    target.appendChild(image);
    return () => {
      if (image.parentElement === target) image.remove();
    };
  }, [altText, flipX, flipY, image]);

  return (
    <HTMLContainer id={shape.id} style={{ width: w, height: h, overflow: 'hidden', borderRadius: crop?.isCircle ? '50%' : undefined }}>
      <div ref={container} className="tl-image-container" style={{
        width: size.w, height: size.h,
        transform: crop ? `translate(${-crop.topLeft.x * size.w}px, ${-crop.topLeft.y * size.h}px)` : undefined,
      }} />
    </HTMLContainer>
  );
}

function PlaybackImageOrDefault({ shape, fallback }: { shape: TLImageShape; fallback: React.ReactNode }) {
  const image = useContext(WarmedPlaybackImages)?.get(shape.id);
  const editor = useEditor();
  const assetId = shape.props.assetId;
  const src = useValue('playback image source', () => {
    const asset = assetId && editor.getAsset(assetId);
    return asset && asset.type === 'image' ? asset.props.src : null;
  }, [assetId, editor]);
  return image && image.getAttribute('src') === src && !shape.props.url ? <PlaybackImage shape={shape} image={image} /> : fallback;
}

export class PlaybackImageShapeUtil extends ImageShapeUtil {
  override component(shape: TLImageShape) {
    return <PlaybackImageOrDefault shape={shape} fallback={super.component(shape)} />;
  }
}
