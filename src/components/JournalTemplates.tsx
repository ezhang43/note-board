import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { NOTE_NAME_MAX } from '../model/journal';
import { STARTERS } from '../model/journalTemplates';
import type { Rich } from '../model/richText';
import { useEscapeLayer, useOutsidePointerDown } from './escapeLayer';
import { CaretIcon, PencilIcon, TrashIcon } from './icons';

// Journal templates (owner request, 2027-01-02): a button under today's page puts one in with one press; the
// person's own are written and changed in a sheet above the page.

/** "+ Template" and its menu: the two that come with the app, the person's own (each with a pencil), and the way to make one. */
export function TemplateMenu({ own, blank, onInsert, onInsertOwn, onEdit, onNew }: { own: { id: string; name: string }[]; blank: boolean; onInsert: (rich: Rich) => void; onInsertOwn: (id: string) => void; onEdit: (id: string) => void; onNew: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useOutsidePointerDown(open, root, () => setOpen(false));
  useEscapeLayer(open, () => {
    setOpen(false);
    button.current?.focus();
    return true;
  });
  useLayoutEffect(() => {
    if (open) menu.current?.scrollIntoView({ block: 'nearest' }); // the page's foot may be at the bottom of the screen
  }, [open]);
  const pick = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  return (
    <span className="jm" ref={root}>
      <button type="button" className="journal-summary-btn" aria-label="Template" aria-haspopup="true" aria-expanded={open} ref={button} onClick={() => setOpen((o) => !o)}>
        + Template <CaretIcon />
      </button>
      {open && (
        <div className="jm-menu" role="group" aria-label="Templates" ref={menu}>
          {STARTERS.map((t) => (
            <button key={t.name} type="button" className="jm-row" onClick={pick(() => onInsert(t.rich))}>
              {t.name}
            </button>
          ))}
          {own.map((t) => (
            <div key={t.id} className="jm-own">
              <button type="button" className="jm-row" onClick={pick(() => onInsertOwn(t.id))}>
                {t.name}
              </button>
              <button type="button" className="jn-del" aria-label={`Edit “${t.name}”`} title="Edit this template" onClick={pick(() => onEdit(t.id))}>
                <PencilIcon />
              </button>
            </div>
          ))}
          <button type="button" className="jm-row jm-new" onClick={pick(onNew)}>
            {blank ? 'New template' : 'Save this page as a template'}
          </button>
        </div>
      )}
    </span>
  );
}

/** One of the person's templates, being written: its name, a trash, Done, and its text box (`children`). A new one has its name selected. */
export function TemplateSheet({ name, isNew, ask, claim, onRename, onDelete, onDone, toText, onName, children }: { name: string; isNew: boolean; ask: number; claim: () => boolean; onRename: (name: string) => void; onDelete: () => void; onDone: () => void; toText: () => void; onName: () => void; children: ReactNode }) {
  const root = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!claim()) return;
    if (isNew) {
      field.current?.focus({ preventScroll: true });
      field.current?.select();
    } else toText();
    root.current?.scrollIntoView({ block: 'nearest' });
  }, [ask]);
  // Renamed elsewhere, or undone: the field shows the name it has now.
  useLayoutEffect(() => {
    if (field.current) field.current.value = name;
  }, [name]);
  const save = () => {
    const typed = field.current?.value;
    if (typed === undefined || typed === name) return;
    field.current!.value = name; // if the name comes out the same (cleared "Untitled template"), the field shows it
    onRename(typed);
  };
  return (
    <section className="journal-notes journal-template" aria-label="Template" ref={root}>
      <div className="jn-head">
        <span className="jm-tag" aria-hidden>
          Template
        </span>
        <input
          ref={field}
          className="jn-rename"
          aria-label="Template name"
          defaultValue={name}
          maxLength={NOTE_NAME_MAX}
          onFocus={onName}
          onBlur={save}
          onKeyDown={(e) => {
            // A key in an input method (IME), such as the Enter that picks a character, is part of the typing.
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Escape') e.currentTarget.value = name;
            if (e.key === 'Enter') e.preventDefault();
            if (e.key === 'Enter' || e.key === 'Escape') toText(); // leaving the field saves the name
          }}
        />
        <button type="button" className="jn-del" aria-label={`Delete “${name}”`} title="Delete this template" onClick={onDelete}>
          <TrashIcon />
        </button>
        <button type="button" className="journal-summary-btn" onClick={onDone}>
          Done
        </button>
      </div>
      {children}
    </section>
  );
}
