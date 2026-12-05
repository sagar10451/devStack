let frameNumber = 0;

/** Keep the painted page available while the live editor mounts another one. */
export function retainPlaybackFrame(stage: HTMLElement) {
  const frame = stage.cloneNode(true) as HTMLElement;
  const source = [stage, ...stage.querySelectorAll('*')];
  const copy = [frame, ...frame.querySelectorAll('*')];
  const ids = new Map<string, string>();
  const prefix = `outgoing-page-${++frameNumber}-`;
  const animated = new Set(stage.getAnimations({ subtree: true }).map(animation =>
    animation.effect instanceof KeyframeEffect ? animation.effect.target : null));

  for (const [index, element] of copy.entries()) {
    if (element.id) {
      ids.set(element.id, prefix + element.id);
      element.id = prefix + element.id;
    }
    for (const attr of ['data-shape-id', 'data-id', 'data-region-id', 'data-overlay-step', 'data-mask-image', 'data-testid']) {
      element.removeAttribute(attr);
    }
    const original = source[index];
    if (element instanceof HTMLCanvasElement && original instanceof HTMLCanvasElement) {
      if (original.width && original.height) element.getContext('2d')?.drawImage(original, 0, 0);
    }
    if (element instanceof HTMLImageElement && original instanceof HTMLImageElement && original.currentSrc) {
      element.removeAttribute('srcset');
      element.src = original.currentSrc;
    }
    if (animated.has(original) && (element instanceof HTMLElement || element instanceof SVGElement)) {
      const appearance = getComputedStyle(original);
      for (const property of ['opacity', 'visibility', 'transform', 'filter', 'clip-path', 'background-position', 'box-shadow']) {
        element.style.setProperty(property, appearance.getPropertyValue(property));
      }
    }
  }
  for (const element of copy) {
    for (const attr of [...element.attributes]) {
      if (!['style', 'fill', 'stroke', 'filter', 'mask', 'clip-path', 'marker-start', 'marker-mid', 'marker-end', 'href', 'xlink:href'].includes(attr.name)) continue;
      const target = attr.value.startsWith('#') ? ids.get(attr.value.slice(1)) : undefined;
      const value = target ? `#${target}` : attr.value.replace(/url\(["']?#([^\s)"']+)["']?\)/g, (match, id: string) =>
        ids.has(id) ? `url(#${ids.get(id)})` : match);
      if (value !== attr.value) attr.value = value;
    }
  }
  frame.querySelectorAll('style').forEach(style => style.remove());
  frame.dataset.outgoingPlaybackFrame = '';
  frame.setAttribute('aria-hidden', 'true');
  frame.inert = true;
  const background = stage.querySelector('.tl-background');
  Object.assign(frame.style, { zIndex: '1000000', pointerEvents: 'none', background: background ? getComputedStyle(background).backgroundColor : '#08090B' });
  stage.after(frame);
  return frame;
}
