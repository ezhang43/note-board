import { useEffect, useRef, useState } from 'react';
import { MAX_SCENE_NAME, MAX_SCENES, stepSceneIndex } from '../model/scenes';
import type { Scene } from '../model/types';
import { announce } from '../store/announce';
import { appStore, useAppState, useViewOnly } from '../store/appStore';
import { glideBoard } from './canvasDom';
import { useEscapeLayer, useOutsidePointerDown } from './escapeLayer';
import { PencilIcon, TrashIcon } from './icons';
import { useListView } from './useListView';
import { usePhone } from './usePhone';

const EMPTY: Scene[] = [];

function ScenesIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 2.5h9a1 1 0 0 1 1 1v10L8 10.5l-5.5 3v-10a1 1 0 0 1 1-1z" />
    </svg>
  );
}

/**
 * Bottom-left Named Camera Scenes control (Wave 2 #01): save, rename, delete, jump to, and step
 * through saved board views. Read-only / public pages show jump & step controls only when scenes exist.
 */
export function ScenesControl() {
  const scenes = useAppState((s) => s.board.scenes ?? EMPTY);
  const boardId = useAppState((s) => s.boards.open);
  const previewing = useAppState((s) => s.ui.preview !== null);
  const panelBlocking = useAppState((s) => s.ui.sidePanel !== null || s.ui.historyOpen || s.ui.checklistOpen);
  const readOnly = useViewOnly() || previewing;
  const phone = usePhone();
  const listed = useListView(); // the list has no camera to move

  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const editingRef = useRef<{ id: string; name: string } | null>(null);
  editingRef.current = editingId ? { id: editingId, name: editName } : null;

  useEffect(() => {
    setOpen(false);
    setActiveId(null);
    setEditingId(null);
    setDraft('');
  }, [boardId]);

  const close = (restoreFocus = false) => {
    setOpen(false);
    setEditingId(null);
    if (restoreFocus) trigger.current?.focus();
  };

  useOutsidePointerDown(open, wrap, () => {
    if (editingRef.current?.name.trim()) appStore.renameScene(editingRef.current.id, editingRef.current.name);
    close(false);
  });
  useEscapeLayer(open, () => {
    if (editingRef.current) {
      setEditingId(null);
      return true;
    }
    close(true);
    return true;
  });

  if (phone && (panelBlocking || listed)) return null;
  if (readOnly && scenes.length === 0) return null;

  const jumpTo = (scene: Scene) => {
    const keyboard = document.documentElement.dataset.input === 'keys';
    if (keyboard) appStore.goToScene(scene);
    else glideBoard(() => appStore.goToScene(scene));
    setActiveId(scene.id);
    announce(`Scene: ${scene.name}`);
  };

  const step = (dir: -1 | 1) => {
    if (!scenes.length) return;
    const curIdx = activeId ? scenes.findIndex((s) => s.id === activeId) : -1;
    const nextIdx = stepSceneIndex(scenes.length, curIdx, dir);
    if (nextIdx >= 0) jumpTo(scenes[nextIdx]);
  };

  const saveCurrent = () => {
    if (readOnly || scenes.length >= MAX_SCENES) return;
    const created = appStore.addScene(draft);
    if (created) {
      setActiveId(created.id);
      setDraft('');
      announce(`Saved scene: ${created.name}`);
    }
  };

  const commitRename = (id: string) => {
    if (editName.trim()) appStore.renameScene(id, editName);
    setEditingId(null);
  };

  return (
    <div className="scenes-control" ref={wrap}>
      {open && (
        <div className="scenes-pop" role="dialog" aria-label="Camera scenes">
          <div className="scenes-pop-head">
            <span className="scenes-pop-title">Scenes</span>
            <span className="scenes-pop-count">{scenes.length}/{MAX_SCENES}</span>
          </div>
          {scenes.length > 0 ? (
            <ul className="scenes-list">
              {scenes.map((scene) => {
                const isEditing = editingId === scene.id;
                return (
                  <li key={scene.id} className={`scenes-row${activeId === scene.id ? ' active' : ''}`}>
                    {isEditing ? (
                      <form
                        className="scenes-rename-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          commitRename(scene.id);
                        }}
                      >
                        <input
                          type="text"
                          className="scenes-input"
                          aria-label="Rename scene"
                          maxLength={MAX_SCENE_NAME}
                          autoFocus
                          value={editName}
                          onChange={(e) => setEditName(e.currentTarget.value)}
                          onBlur={() => commitRename(scene.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.stopPropagation();
                              setEditingId(null);
                            }
                          }}
                        />
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="scenes-jump"
                          onClick={() => {
                            jumpTo(scene);
                            if (phone) close(false);
                          }}
                        >
                          <span className="scenes-dot" aria-hidden="true" />
                          <span className="scenes-name">{scene.name}</span>
                        </button>
                        {!readOnly && (
                          <div className="scenes-row-acts">
                            <button
                              type="button"
                              className="icon-button scenes-act"
                              aria-label={`Rename scene ${scene.name}`}
                              title="Rename scene"
                              onClick={() => {
                                setEditingId(scene.id);
                                setEditName(scene.name);
                              }}
                            >
                              <PencilIcon />
                            </button>
                            <button
                              type="button"
                              className="icon-button scenes-act scenes-del"
                              aria-label={`Delete scene ${scene.name}`}
                              title="Delete scene"
                              onClick={() => {
                                appStore.deleteScene(scene.id);
                                if (activeId === scene.id) setActiveId(null);
                              }}
                            >
                              <TrashIcon />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="scenes-empty">Save the current view to jump back here in one click.</p>
          )}
          {!readOnly && (
            <form
              className="scenes-add"
              onSubmit={(e) => {
                e.preventDefault();
                saveCurrent();
              }}
            >
              <input
                type="text"
                className="scenes-input"
                aria-label="Scene name"
                placeholder={`View ${scenes.length + 1}`}
                maxLength={MAX_SCENE_NAME}
                disabled={scenes.length >= MAX_SCENES}
                value={draft}
                onChange={(e) => setDraft(e.currentTarget.value)}
              />
              <button type="submit" className="scenes-save" disabled={scenes.length >= MAX_SCENES}>
                Save view
              </button>
            </form>
          )}
        </div>
      )}
      <div className="scenes-bar" role="group" aria-label="Camera scenes">
        <button
          ref={trigger}
          type="button"
          className="scenes-pill-btn"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={scenes.length ? `Scenes (${scenes.length})` : 'Scenes'}
          title="Saved camera scenes"
          onClick={() => setOpen((o) => !o)}
        >
          <ScenesIcon />
          <span className="scenes-label">Scenes</span>
          {scenes.length > 0 && <span className="scenes-badge">{scenes.length}</span>}
        </button>
        {scenes.length >= 2 && (
          <>
            <button type="button" className="scenes-step" aria-label="Previous scene" title="Previous scene" onClick={() => step(-1)}>
              ‹
            </button>
            <button type="button" className="scenes-step" aria-label="Next scene" title="Next scene" onClick={() => step(1)}>
              ›
            </button>
          </>
        )}
      </div>
    </div>
  );
}
