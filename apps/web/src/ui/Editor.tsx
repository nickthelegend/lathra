/** The editor of /fhe: CodeMirror in Lathra's colours. A line is marked while it runs and says how long it took. Loaded with that page only. */
import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { HighlightStyle, bracketMatching, indentOnInput, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { Compartment, EditorState, Prec, StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, drawSelection, keymap, lineNumbers, type DecorationSet } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { Mark } from "../lib/fhe/run";

const COLOURS = syntaxHighlighting(HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.modifier], color: "#c0a4ff" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "#ff7cc0", fontWeight: "600" },
  { tag: [t.number, t.string, t.bool, t.special(t.string)], color: "#ffd9a8" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "#a093a9" },
  { tag: [t.variableName, t.propertyName, t.operator, t.punctuation], color: "#f1e7f3" },
]));

const time = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
class Took extends WidgetType {
  constructor(readonly text: string) { super(); }
  eq(o: Took) { return o.text === this.text; }
  toDOM() {
    const el = document.createElement("span");
    el.className = "ln-took";
    el.textContent = this.text;
    return el;
  }
}
const setMarks = StateEffect.define<Record<number, Mark>>();
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(was, tr) {
    let now = tr.docChanged ? Decoration.none : was;
    for (const e of tr.effects) if (e.is(setMarks)) {
      const all: Range<Decoration>[] = [];
      for (const [n, m] of Object.entries(e.value)) {
        if (Number(n) > tr.state.doc.lines) continue;
        const l = tr.state.doc.line(Number(n));
        all.push(Decoration.line({ class: `ln-${m.is}` }).range(l.from));
        if (m.is === "done") all.push(Decoration.widget({ widget: new Took(time(m.ms)), side: 1 }).range(l.to));
      }
      now = Decoration.set(all, true);
    }
    return now;
  },
  provide: (f) => EditorView.decorations.from(f),
});
const locked = new Compartment();

interface EditorProps {
  value: string;
  onChange: (code: string) => void;
  onRun: () => void;
  /** nothing can be changed while it runs */
  busy: boolean;
  marks: Record<number, Mark>;
  /** the first line that is no JavaScript */
  onBroken: (line: number | null) => void;
}
export default function Editor(p: EditorProps) {
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const last = useRef(p);
  last.current = p;
  useEffect(() => {
    const v = new EditorView({
      parent: box.current!,
      state: EditorState.create({
        doc: last.current.value,
        extensions: [
          Prec.highest(keymap.of([{ key: "Mod-Enter", run: () => (last.current.onRun(), true) }])),
          lineNumbers(), history(), drawSelection(), indentOnInput(), bracketMatching(), javascript(), COLOURS, marks, EditorView.lineWrapping,
          keymap.of([...defaultKeymap, ...historyKeymap]),
          locked.of(EditorState.readOnly.of(false)),
          EditorView.contentAttributes.of({ "aria-label": "Code", spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            last.current.onChange(u.state.doc.toString());
            last.current.onBroken(broken(u.state));
          }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
  }, []);
  useEffect(() => {
    const v = view.current!;
    if (v.state.doc.toString() !== p.value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: p.value } });
  }, [p.value]);
  useEffect(() => view.current!.dispatch({ effects: locked.reconfigure(EditorState.readOnly.of(p.busy)) }), [p.busy]);
  useEffect(() => view.current!.dispatch({ effects: setMarks.of(p.marks) }), [p.marks, p.value]);
  return <div ref={box} className="fx-edit" />;
}

/** Where the code stops being JavaScript. */
function broken(state: EditorState): number | null {
  let at: number | null = null;
  syntaxTree(state).iterate({ enter: (n) => (at === null && n.type.isError && (at = state.doc.lineAt(n.from).number), at === null) });
  return at;
}
