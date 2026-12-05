import { useEffect, useLayoutEffect, useState } from 'react';
import { MediaHelpers } from 'tldraw';
import type { Editor, TLShapeId } from 'tldraw';

const noImages: ReadonlySet<string> = new Set();

export function usePreloadedImages(editor: Editor | null, locked: boolean, imagesByPage: ReadonlyMap<string, ReadonlySet<string>>) {
  const [warmed, setWarmed] = useState<{ imagesByPage: typeof imagesByPage; editor: Editor; images: ReadonlyMap<string, HTMLImageElement> }>();
  // Keep the actual decoded elements for static shapes, so changing pages can
  // mount them directly without waiting for another asset resolve or decode.
  useEffect(() => {
    if (!editor || !locked) return;
    let disposed = false;
    const pending = new Set<string>();
    const load = async (id: string, image: HTMLImageElement, reusable: boolean) => {
      try { await image.decode(); } catch { return; }
      if (disposed || !reusable) return;
      image.dataset.predecodedPlaybackImage = '';
      setWarmed(previous => ({
        imagesByPage, editor,
        images: new Map([...(previous?.imagesByPage === imagesByPage && previous.editor === editor ? previous.images : []), [id, image]]),
      }));
    };
    for (const ids of imagesByPage.values()) for (const id of ids) {
      const shape = editor.getShape(id as TLShapeId);
      if (shape?.type !== 'image' || !shape.props.assetId) continue;
      const asset = editor.getAsset(shape.props.assetId);
      if (asset?.type !== 'image' || !asset.props.src || pending.has(id)) continue;
      pending.add(id);
      const image = new Image();
      image.className = 'tl-image';
      image.draggable = false;
      image.referrerPolicy = 'strict-origin-when-cross-origin';
      image.src = asset.props.src;
      const mime = asset.props.mimeType ?? '';
      void load(id, image, !shape.props.url && !asset.props.isAnimated && !MediaHelpers.isAnimatedImageType(mime) && !mime.startsWith('video/'));
    }
    return () => { disposed = true; };
  }, [editor, locked, imagesByPage]);

  const page = editor?.getCurrentPageId();
  const ids = page ? imagesByPage.get(page) : undefined;
  const [ready, setReady] = useState<{ page: typeof page; ids: ReadonlySet<string> }>();
  useLayoutEffect(() => {
    const stage = document.getElementById('canvas-export-area');
    if (!locked || !stage || !ids?.size) return;
    let disposed = false;
    const requested = new WeakMap<HTMLImageElement, string>();
    const scan = () => {
      for (const id of ids) {
        const image = stage.querySelector<HTMLImageElement>(`[data-shape-id="${CSS.escape(id)}"] img`);
        if (!image?.complete || !image.naturalWidth || requested.get(image) === image.currentSrc) continue;
        const src = image.currentSrc;
        requested.set(image, src);
        const markReady = () => {
          if (disposed || !image.isConnected || src !== image.currentSrc) return;
          setReady(previous => ({ page, ids: new Set([...(previous && previous.page === page ? previous.ids : []), id]) }));
        };
        if (image.hasAttribute('data-predecoded-playback-image')) markReady();
        else void image.decode().then(markReady).catch(() => {});
      }
    };
    setReady({ page, ids: noImages });
    scan();
    stage.addEventListener('load', scan, true);
    const observer = new MutationObserver(scan);
    observer.observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
    return () => {
      disposed = true;
      observer.disconnect();
      stage.removeEventListener('load', scan, true);
    };
  }, [page, locked, ids]);
  return {
    ready: ready && ready.page === page ? ready.ids : noImages,
    warmed: locked && warmed?.imagesByPage === imagesByPage && warmed.editor === editor ? warmed.images : undefined,
  };
}
