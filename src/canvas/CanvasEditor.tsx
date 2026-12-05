import { createContext, useCallback, useContext, useRef, memo } from 'react';
import { AssetToolbarItem, DefaultToolbar, HandToolbarItem, SelectToolbarItem, Tldraw, loadSnapshot } from 'tldraw';
import type { Editor } from 'tldraw';
import 'tldraw/tldraw.css';
import { CodeBlockShapeUtil } from './shapes/CodeBlockShape';
import { MarkdownBlockShapeUtil } from './shapes/MarkdownBlockShape';
import { GlowNotesShapeUtil } from './shapes/GlowNotesShape';
import { StickyNoteShapeUtil } from './shapes/StickyNoteShape';
import { ChapterNameShapeUtil } from './shapes/ChapterNameShape';
import { IntroShapeUtil, IntroPlaybackContext } from './intro/IntroShape';
import { INTRO_EDITING, type IntroPlayback } from './intro/playback';
import { PlaybackImageShapeUtil, WarmedPlaybackImages } from './PlaybackImageShape';

const customShapeUtils = [CodeBlockShapeUtil, MarkdownBlockShapeUtil, GlowNotesShapeUtil, StickyNoteShapeUtil, ChapterNameShapeUtil, IntroShapeUtil, PlaybackImageShapeUtil];
const CanvasToolSwitch = createContext<(() => void) | undefined>(undefined);
function LessonToolbar() {
  const onSwitchTool = useContext(CanvasToolSwitch);
  return (
    <div onClickCapture={event => {
      if (event.target instanceof Element && event.target.closest('button')) onSwitchTool?.();
    }}>
      <DefaultToolbar minItems={3} maxItems={3}>
        <SelectToolbarItem />
        <HandToolbarItem />
        <AssetToolbarItem />
      </DefaultToolbar>
    </div>
  );
}
const canvasComponents = {
  PageMenu: null, MainMenu: null, QuickActions: null, ActionsMenu: null, HelpMenu: null,
  NavigationPanel: null, Toolbar: LessonToolbar,
};

interface CanvasEditorProps {
  snapshot: unknown | null;
  onEditorReady: (editor: Editor) => void;
  onDocumentChange: () => void;
  hideUi?: boolean;
  onLoadError?: (error: Error) => void;
  introPlayback?: IntroPlayback;
  onSwitchTool?: () => void;
  warmedPlaybackImages?: ReadonlyMap<string, HTMLImageElement>;
}

export default memo(function CanvasEditor({
  snapshot,
  onEditorReady,
  onDocumentChange,
  hideUi = false,
  onLoadError,
  introPlayback = INTRO_EDITING,
  onSwitchTool,
  warmedPlaybackImages,
}: CanvasEditorProps) {
  const editorRef = useRef<Editor | null>(null);

  const handleMount = useCallback((editor: Editor) => {
    if (editorRef.current !== editor) {
      // React can rerun the mount effect with the same editor in development.
      if (snapshot) {
        try {
          loadSnapshot(editor.store, snapshot as Parameters<typeof loadSnapshot>[1]);
        } catch (e) {
          if (onLoadError) { onLoadError(e as Error); return; }
          console.warn('Failed to load snapshot:', e);
        }
      }
      editorRef.current = editor;
      onEditorReady(editor);
    }

    // Lightweight change listener — just marks dirty, no serialization
    return editor.store.listen(onDocumentChange, { scope: 'document' });
  }, [snapshot, onEditorReady, onDocumentChange, onLoadError]);

  return (
    <div className="w-full h-full lesson-canvas-editor">
      <CanvasToolSwitch.Provider value={onSwitchTool}><IntroPlaybackContext.Provider value={introPlayback}>
      <WarmedPlaybackImages.Provider value={warmedPlaybackImages}><Tldraw
        onMount={handleMount}
        hideUi={hideUi}
        shapeUtils={customShapeUtils}
        colorScheme="dark"
        components={canvasComponents}
      /></WarmedPlaybackImages.Provider></IntroPlaybackContext.Provider></CanvasToolSwitch.Provider>
    </div>
  );
});
