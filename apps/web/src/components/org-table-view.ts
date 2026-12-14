"use client";

import {
  createElement as h,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  SyntheticEvent,
  ClipboardEvent as ReactClipboardEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactElement,
  ReactNode,
} from "react";
import {
  cellKey,
  readRepeat,
  repeatText,
  textGrid,
  type OrgTable,
} from "@openceo/integration-company";
import { CompanyClient } from "@openceo/integration-company/client";
import {
  clearText,
  columnName,
  columnValues,
  fillDown,
  grown,
  insert,
  merge,
  mergeAt,
  parseTsv,
  paste,
  rectOf,
  remove,
  setStyle,
  setText,
  setWidth,
  toHtmlTable,
  toTsv,
  unmerge,
  viewOrder,
  type Filters,
  type Rect,
  type SortBy,
  type StylePatch,
} from "../client/org-sheet.ts";
import { TeamsPanel } from "./org-teams-panel.ts";

/**
 * The organization table, as the owner edits it (CO-082, ADR 0108).
 *
 * A sheet that handles like a spreadsheet's. On a PC the keys go to one
 * hidden box laid over the chosen cell: arrows, Tab and Enter move, typing
 * writes over the cell (Japanese too, since the input method writes into a
 * real text box), F2 or a double-click changes what the cell says, Ctrl+C
 * and Ctrl+V trade cells with Excel. On a phone the bar on top writes in the
 * chosen cell. Sorting and filtering from the header's ▾ only change what
 * is shown. Nothing is kept until the owner saves; the server checks the
 * table again and refuses one saved elsewhere since.
 */

const client = new CompanyClient();

const FILLS = [
  "#fff2cc",
  "#dbe7f5",
  "#e2f0d9",
  "#fce4d6",
  "#ead1dc",
  "#1f3a5f",
];
const INKS = ["#c00000", "#1f3a5f", "#2e7d32", "#ffffff"];
const ROW_HEAD = 52;
const HISTORY = 50;

interface At {
  readonly r: number;
  readonly c: number;
}

/** A cell being written in: typed over, or changed in place (F2). */
interface Editing {
  readonly value: string;
  /** Changed in place: the arrows move the caret, not the cell. */
  readonly inPlace: boolean;
}

interface Menu {
  readonly kind: "filter" | "cell";
  readonly c: number;
  readonly x: number;
  readonly y: number;
}

export function OrgTableView(): ReactElement {
  const [table, setTable] = useState<OrgTable | null>(null);
  const baseline = useRef<OrgTable | null>(null);
  const [basedOn, setBasedOn] = useState("");
  const [seeded, setSeeded] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [past, setPast] = useState<OrgTable[]>([]);
  const [future, setFuture] = useState<OrgTable[]>([]);
  // In shown rows: with a sort or a filter, row n is the n-th row shown.
  const [anchor, setAnchor] = useState<At>({ r: 0, c: 0 });
  const [focus, setFocus] = useState<At>({ r: 0, c: 0 });
  const [editing, setEditing] = useState<Editing | null>(null);
  const [sort, setSort] = useState<SortBy | null>(null);
  const [filters, setFilters] = useState<Filters>({});
  const [menu, setMenu] = useState<Menu | null>(null);
  const [extending, setExtending] = useState(false);
  const [preview, setPreview] = useState<{
    table: OrgTable;
    review: string;
    formal: string;
    details: string;
  } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (preview) dialog.current?.showModal();
  }, [preview]);
  const [busy, setBusy] = useState(false);
  // The teams' panel over the sheet (ADR 0111), and whether it has changes.
  const [teamsOpen, setTeamsOpen] = useState(false);
  const [teamsDirty, setTeamsDirty] = useState(false);
  const [message, setMessage] = useState<{
    readonly bad: boolean;
    readonly text: string;
  } | null>(null);
  const sheet = useRef<HTMLDivElement | null>(null);
  const sink = useRef<HTMLTextAreaElement | null>(null);
  const bar = useRef<HTMLTextAreaElement | null>(null);
  const dragging = useRef(false);
  const caretToEnd = useRef(false);
  // Where the box and the scroll go, in shown rows, set as the sheet draws.
  const activeAt = useRef<At>({ r: 0, c: 0 });
  const focusAt = useRef<At>({ r: 0, c: 0 });

  const load = async () => {
    setBusy(true);
    try {
      const answer = await client.orgTable();
      baseline.current = answer.table;
      setTable(answer.table);
      setBasedOn(answer.table.updatedAt);
      setSeeded(answer.seeded);
      setDirty(false);
      setPast([]);
      setFuture([]);
      setEditing(null);
      setMessage(null);
    } catch (error) {
      setMessage({ bad: true, text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!table || dirty || busy || editing || teamsOpen || preview) return;
    let stopped = false;
    const poll = async () => {
      try {
        const fresh = await client.orgTable();
        if (!stopped && fresh.table.updatedAt !== table.updatedAt) {
          baseline.current = fresh.table;
          setTable(fresh.table);
          setBasedOn(fresh.table.updatedAt);
          setPast([]);
          setFuture([]);
          setSeeded(fresh.seeded);
        }
      } catch (error) {
        if (!stopped) setMessage({ bad: true, text: (error as Error).message });
      }
    };
    const timer = window.setInterval(() => void poll(), 3000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [table, dirty, busy, editing, teamsOpen, preview]);
  const loaded = table !== null;
  useEffect(() => {
    // A PC's keys go to the sheet at once; a phone's keyboard stays down.
    if (loaded && window.matchMedia("(pointer: fine)").matches) {
      sink.current?.focus({ preventScroll: true });
    }
  }, [loaded]);

  useEffect(() => {
    const up = () => {
      dragging.current = false;
    };
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);

  useEffect(() => {
    if (!dirty && !teamsDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, teamsDirty]);

  // The writing box sits on the chosen cell, and grows while it is written in.
  useLayoutEffect(() => {
    const box = sink.current;
    const outer = sheet.current;
    if (!box || !outer) return;
    const at = activeAt.current;
    const cell = outer.querySelector<HTMLElement>(
      `[data-at="${String(at.r)},${String(at.c)}"]`,
    );
    if (!cell) return;
    const from = outer.getBoundingClientRect();
    const rect = cell.getBoundingClientRect();
    box.style.left = `${String(rect.left - from.left)}px`;
    box.style.top = `${String(rect.top - from.top)}px`;
    box.style.width = `${String(rect.width)}px`;
    box.style.height = `${String(rect.height)}px`;
    if (editing) {
      box.style.height = "auto";
      box.style.height = `${String(Math.max(rect.height, box.scrollHeight + 2))}px`;
    }
    if (caretToEnd.current) {
      caretToEnd.current = false;
      box.setSelectionRange(box.value.length, box.value.length);
    }
  });

  useEffect(() => {
    const at = focusAt.current;
    sheet.current
      ?.querySelector(`[data-at="${String(at.r)},${String(at.c)}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [focus.r, focus.c]);

  if (!table) {
    return h(
      "main",
      { className: "org-page" },
      h(TopBar, {
        status: busy ? "読み込んでいます…" : "",
        onTeams: () => setTeamsOpen(true),
      }),
      message
        ? h("p", { className: "org-message bad", role: "alert" }, message.text)
        : null,
    );
  }

  const grid = textGrid(table);
  const view = viewOrder(table, sort, filters);
  const asIs = view.every((r, i) => r === i);
  const last: At = { r: view.length - 1, c: table.columns.length - 1 };
  const clamp = (at: At): At => ({
    r: Math.max(0, Math.min(last.r, at.r)),
    c: Math.max(0, Math.min(last.c, at.c)),
  });
  const a = clamp(anchor);
  const f = clamp(focus);
  const rowOf = (vr: number) => view[vr] ?? 0;
  // As shown, a merge is chosen whole; sorted or filtered, merges are not drawn.
  const selection: Rect = asIs ? grown(table, rectOf(a, f)) : rectOf(a, f);
  const topLeft = (vr: number, c: number): At => {
    const one = mergeAt(table, rowOf(vr), c);
    return one ? { r: one.r, c: one.c } : { r: rowOf(vr), c };
  };
  /** The chosen cell in the table: a merge's top-left. */
  const active = topLeft(a.r, a.c);
  activeAt.current = asIs ? active : a;
  focusAt.current = asIs ? topLeft(f.r, f.c) : f;
  const activeText = table.cells[cellKey(active.r, active.c)]?.text ?? "";
  // Columns the owner named for when (ADR 0109): each cell says how it
  // reads as a schedule. Shown only; nothing is set from the table itself.
  const whenColumns = new Set(
    table.columns.flatMap((_, c) =>
      WHEN_HEADER.test(grid[table.header]?.[c] ?? "") ? [c] : [],
    ),
  );
  const activeRepeat = active.r > table.header ? readRepeat(activeText) : null;
  /** A row in words, with its column names, for the schedule made from it. */
  const rowWords = (r: number): string => {
    const seen: string[] = [];
    return table.columns
      .flatMap((_, c) => {
        const value = (grid[r]?.[c] ?? "").trim();
        if (!value || seen.at(-1) === value) return [];
        seen.push(value);
        const name = (grid[table.header]?.[c] ?? "").trim();
        return [name && name !== value ? `${name}: ${value}` : value];
      })
      .join("\n");
  };
  const scheduleLink = activeRepeat
    ? `/permissions?${new URLSearchParams({
        repeat: activeText,
        text: rowWords(active.r),
      }).toString()}`
    : null;
  const selectionCount =
    (selection.r2 - selection.r1 + 1) * (selection.c2 - selection.c1 + 1);

  /** One change, kept for undo unless it continues the last (the bar's typing). */
  const change = (next: OrgTable, record = true) => {
    if (next === table) return;
    if (record) {
      setPast((list) => [...list.slice(1 - HISTORY), table]);
      setFuture([]);
    }
    setTable(next);
    setDirty(true);
    setMessage(null);
  };

  const undo = () => {
    const before = past[past.length - 1];
    if (!before) return;
    setPast(past.slice(0, -1));
    setFuture([table, ...future].slice(0, HISTORY));
    setTable(before);
    setEditing(null);
    setDirty(true);
  };

  const redo = () => {
    const after = future[0];
    if (!after) return;
    setFuture(future.slice(1));
    setPast([...past, table].slice(-HISTORY));
    setTable(after);
    setEditing(null);
    setDirty(true);
  };

  const select = (at: At, extend: boolean) => {
    const to = clamp(at);
    if (!extend) setAnchor(to);
    setFocus(to);
  };

  const move = (dr: number, dc: number, extend = false) =>
    select({ r: (extend ? f : a).r + dr, c: (extend ? f : a).c + dc }, extend);

  const startEdit = (keep: boolean) => {
    setEditing({ value: keep ? activeText : "", inPlace: keep });
    caretToEnd.current = true;
    sink.current?.focus({ preventScroll: true });
  };

  /** Keeps what the cell box says, as one change. */
  const commit = () => {
    if (!editing) return;
    if (editing.value !== activeText) {
      change(setText(table, active.r, active.c, editing.value));
    }
    setEditing(null);
  };

  const linkRows = async () => {
    const formal =
      preview?.formal ??
      window.prompt(
        "編成行（A所属・B社員名）の行番号。例 10-12,15。対象なしは空欄",
      );
    if (formal === null) return;
    const details =
      preview?.details ??
      window.prompt(
        "詳細行（B社員名・Cは役職一致時のみ）の行番号。例 3-6,8。対象なしは空欄",
      );
    if (details === null) return;
    setBusy(true);
    try {
      const result = await client.linkOrgRows(
        basedOn,
        formal,
        details,
        preview?.review,
      );
      if (!preview) {
        setPreview({ ...result, formal, details });
        return;
      }
      setPreview(null);
      baseline.current = result.table;
      setTable(result.table);
      setBasedOn(result.table.updatedAt);
      setPast([]);
      setFuture([]);
      setMessage({
        bad: false,
        text: "既存行を同期し、同期欄を追加しました。",
      });
    } catch (error) {
      setPreview(null);
      setMessage({ bad: true, text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const save = async (syncDirectory = false) => {
    setBusy(true);
    try {
      const answer = await client.saveOrgTable(table, basedOn, syncDirectory);
      baseline.current = answer.table;
      setTable(answer.table);
      setBasedOn(answer.table.updatedAt);
      setSeeded(false);
      setDirty(false);
      setMessage({ bad: false, text: "保存しました。" });
    } catch (error) {
      setMessage({ bad: true, text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const reconcile = async () => {
    const base = baseline.current;
    if (!base) return;
    setBusy(true);
    try {
      const latest = (await client.orgTable()).table;
      const shape = (t: OrgTable) =>
        JSON.stringify([t.columns, t.rows, t.header, t.merges]);
      if (shape(base) !== shape(table) || shape(base) !== shape(latest))
        throw new Error(
          "行・列・結合が変わっています。編集中の範囲をコピーしてから読み直してください。",
        );
      const cells = { ...latest.cells };
      for (const key of new Set([
        ...Object.keys(base.cells),
        ...Object.keys(table.cells),
      ])) {
        const local = table.cells[key],
          remote = latest.cells[key],
          original = base.cells[key];
        if (
          JSON.stringify(local) === JSON.stringify(original) ||
          JSON.stringify(local) === JSON.stringify(remote)
        )
          continue;
        if (JSON.stringify(remote) !== JSON.stringify(original)) {
          const [r = 0, c = 0] = key.split(",").map(Number);
          if (
            !window.confirm(
              columnName(c) +
                String(r + 1) +
                " の変更が競合しています。書式も含めて選択してください。\nOK：編集中「" +
                (local?.text ?? "") +
                "」\nキャンセル：保存済み「" +
                (remote?.text ?? "") +
                "」",
            )
          )
            continue;
        }
        if (local) cells[key] = local;
        else delete cells[key];
      }
      if (baseline.current !== base) return;
      baseline.current = latest;
      setBasedOn(latest.updatedAt);
      setTable({ ...latest, cells });
      setPast([]);
      setFuture([]);
      setDirty(true);
      setMessage({
        bad: false,
        text: "変更をまとめました。内容を確認して保存してください。",
      });
    } catch (error) {
      setMessage({ bad: true, text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const reload = () => {
    if (
      dirty &&
      !window.confirm("保存していない変更を捨てて、読み直しますか？")
    )
      return;
    void load();
  };

  /** Applies a change to each chosen row as shown, so a filter's hidden rows are left alone. */
  const eachRow = (apply: (t: OrgTable, rect: Rect) => OrgTable): OrgTable => {
    let out = table;
    for (let vr = selection.r1; vr <= selection.r2; vr += 1) {
      const r = rowOf(vr);
      out = apply(out, { r1: r, r2: r, c1: selection.c1, c2: selection.c2 });
    }
    return out;
  };
  const style = (patch: StylePatch) =>
    change(eachRow((t, rect) => setStyle(t, rect, patch)));
  const clear = () => change(eachRow(clearText));

  const resetView = () => {
    setSort(null);
    setFilters({});
  };
  const rows = { from: selection.r1, count: selection.r2 - selection.r1 + 1 };
  const cols = { from: selection.c1, count: selection.c2 - selection.c1 + 1 };
  const onlyAsIs = asIs
    ? {}
    : { disabled: true, title: "並べ替え・絞り込みを解除すると使えます" };
  const actions = {
    rowAbove: () => change(insert(table, "rows", rows.from, rows.count)),
    rowBelow: () => change(insert(table, "rows", selection.r2 + 1, rows.count)),
    rowDelete: () => {
      const gone = Array.from({ length: rows.count }, (_, i) =>
        rowOf(rows.from + i),
      ).sort((x, y) => y - x);
      change(gone.reduce((t, r) => remove(t, "rows", r, 1), table));
      select({ r: rows.from, c: a.c }, false);
    },
    columnLeft: () => {
      change(insert(table, "columns", cols.from, cols.count));
      resetView();
    },
    columnRight: () => {
      change(insert(table, "columns", selection.c2 + 1, cols.count));
      resetView();
    },
    columnDelete: () => {
      change(remove(table, "columns", cols.from, cols.count));
      resetView();
      select({ r: a.r, c: cols.from }, false);
    },
    merge: () => change(merge(table, selection)),
    unmerge: () => change(unmerge(table, selection)),
  };
  const widen = (by: number) =>
    change(
      setWidth(
        table,
        selection.c1,
        selection.c2,
        (table.columns[selection.c1]?.width ?? 120) + by,
      ),
    );

  /** What the chosen cells show, as rows of text. */
  const chosenText = (): string[][] => {
    const out: string[][] = [];
    for (let vr = selection.r1; vr <= selection.r2; vr += 1) {
      const line: string[] = [];
      for (let c = selection.c1; c <= selection.c2; c += 1) {
        line.push(shownText(vr, c));
      }
      out.push(line);
    }
    return out;
  };
  /** A cell's text as drawn: covered by a merge it is drawn empty, as shown. */
  const shownText = (vr: number, c: number): string => {
    const r = rowOf(vr);
    if (!asIs) return grid[r]?.[c] ?? "";
    const one = mergeAt(table, r, c);
    if (one && (one.r !== r || one.c !== c)) return "";
    return table.cells[cellKey(r, c)]?.text ?? "";
  };

  const onCopy = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    if (editing) return;
    event.preventDefault();
    const chosen = chosenText();
    event.clipboardData.setData("text/plain", toTsv(chosen));
    event.clipboardData.setData("text/html", toHtmlTable(chosen));
    event.currentTarget.value = "";
    setMessage({
      bad: false,
      text: `${String(selectionCount)} セルをコピーしました。Excel にもそのまま貼れます。`,
    });
  };

  const onCut = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    if (editing) return;
    onCopy(event);
    clear();
  };

  const onPaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    if (editing) return;
    event.preventDefault();
    const text = event.clipboardData.getData("text/plain");
    if (!text) return;
    const result = paste(table, view, selection, parseTsv(text));
    change(result.table);
    setAnchor({ r: result.block.r1, c: result.block.c1 });
    setFocus({ r: result.block.r2, c: result.block.c2 });
  };

  /** Ctrl+C and Ctrl+X: a selection in the box, so the browser copies at all. */
  const readyToCopy = (box: HTMLTextAreaElement) => {
    box.value = toTsv(chosenText()) || " ";
    box.select();
  };

  const onKey = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    // The input method is choosing words: its keys are its own.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key;
    const arrows: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    if (editing) {
      if (key === "Escape") {
        event.preventDefault();
        setEditing(null);
      } else if (key === "Enter" && event.altKey) {
        // A line break inside the cell, as Excel's Alt+Enter.
        event.preventDefault();
        const box = event.currentTarget;
        const at = box.selectionStart;
        const value = `${editing.value.slice(0, at)}\n${editing.value.slice(box.selectionEnd)}`;
        setEditing({ ...editing, value });
        requestAnimationFrame(() => box.setSelectionRange(at + 1, at + 1));
      } else if (key === "Enter" || key === "Tab") {
        event.preventDefault();
        commit();
        if (key === "Enter") move(event.shiftKey ? -1 : 1, 0);
        else move(0, event.shiftKey ? -1 : 1);
      } else if (!editing.inPlace && arrows[key]) {
        event.preventDefault();
        commit();
        const [dr, dc] = arrows[key];
        move(dr, dc);
      }
      return;
    }
    const arrow = arrows[key];
    if (arrow) {
      event.preventDefault();
      const [dr, dc] = arrow;
      // Ctrl+arrow jumps to the edge of the table.
      const far = mod ? Math.max(last.r, last.c) : 1;
      move(dr * far, dc * far, event.shiftKey);
    } else if (key === "Enter") {
      event.preventDefault();
      move(event.shiftKey ? -1 : 1, 0);
    } else if (key === "Tab") {
      event.preventDefault();
      move(0, event.shiftKey ? -1 : 1);
    } else if (key === "F2") {
      event.preventDefault();
      startEdit(true);
    } else if (key === "Delete" || key === "Backspace") {
      event.preventDefault();
      clear();
    } else if (key === "Home") {
      event.preventDefault();
      select({ r: mod ? 0 : f.r, c: 0 }, event.shiftKey);
    } else if (key === "End") {
      event.preventDefault();
      select({ r: mod ? last.r : f.r, c: last.c }, event.shiftKey);
    } else if (key === "PageDown" || key === "PageUp") {
      event.preventDefault();
      move(key === "PageDown" ? 10 : -10, 0, event.shiftKey);
    } else if (key === "Escape") {
      setMenu(null);
    } else if (mod) {
      const letter = key.toLowerCase();
      if (letter === "z" && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if (letter === "y" || (letter === "z" && event.shiftKey)) {
        event.preventDefault();
        redo();
      } else if (letter === "s") {
        event.preventDefault();
        void save();
      } else if (letter === "a") {
        event.preventDefault();
        setAnchor({ r: 0, c: 0 });
        setFocus(last);
      } else if (letter === "d") {
        event.preventDefault();
        change(fillDown(table, view, selection));
      } else if (letter === "b") {
        event.preventDefault();
        style({ bold: !table.cells[cellKey(active.r, active.c)]?.bold });
      } else if (letter === "c" || letter === "x") {
        readyToCopy(event.currentTarget);
      }
    }
  };

  /** Moves to the bar, the caret after what the cell already says. */
  const writeInBar = () => {
    const box = bar.current;
    if (!box) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  };

  const startResize = (
    event: ReactPointerEvent<HTMLSpanElement>,
    column: number,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = table.columns[column]?.width ?? 120;
    const base = table;
    setPast((list) => [...list.slice(1 - HISTORY), base]);
    setFuture([]);
    const moveTo = (step: PointerEvent) => {
      setTable(
        setWidth(base, column, column, startWidth + step.clientX - startX),
      );
      setDirty(true);
    };
    const stop = () => {
      window.removeEventListener("pointermove", moveTo);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", moveTo);
    window.addEventListener("pointerup", stop);
  };

  const inside = (vr: number, c: number) =>
    vr >= selection.r1 &&
    vr <= selection.r2 &&
    c >= selection.c1 &&
    c <= selection.c2;
  const covered = new Set<string>();
  if (asIs) {
    for (const one of table.merges) {
      for (let r = one.r; r < one.r + one.rows; r += 1) {
        for (let c = one.c; c < one.c + one.cols; c += 1) {
          if (r !== one.r || c !== one.c) covered.add(cellKey(r, c));
        }
      }
    }
  }

  const keepFocus = (event: ReactMouseEvent) => event.preventDefault();
  const pickCell = (
    event: ReactPointerEvent<HTMLElement>,
    vr: number,
    c: number,
  ) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (editing) commit();
    setMenu(null);
    const extend = event.shiftKey || extending;
    select({ r: vr, c }, extend);
    if (event.pointerType === "mouse") {
      if (!extend) dragging.current = true;
      sink.current?.focus({ preventScroll: true });
    }
  };
  const openCellMenu = (
    event: ReactMouseEvent<HTMLElement>,
    vr: number,
    c: number,
  ) => {
    event.preventDefault();
    if (editing) commit();
    if (!inside(vr, c)) select({ r: vr, c }, false);
    setMenu({ kind: "cell", c, x: event.clientX, y: event.clientY });
    sink.current?.focus({ preventScroll: true });
  };

  const filtered = Object.keys(filters).length > 0;
  const status = [
    dirty
      ? "保存していない変更があります"
      : seeded
        ? "まだ保存していません"
        : table.updatedAt
          ? `保存済み ${new Date(table.updatedAt).toLocaleString("ja-JP")}`
          : "",
    asIs ? "" : `${String(view.length - table.header - 1)} 行を表示中`,
  ]
    .filter(Boolean)
    .join("・");

  return h(
    "main",
    { className: "org-page", inert: busy && !preview },
    preview
      ? h(
          "dialog",
          {
            ref: dialog,
            style: { maxWidth: "90vw", maxHeight: "80vh" },
            onCancel: (event: SyntheticEvent<HTMLDialogElement>) => {
              event.preventDefault();
              if (!busy) setPreview(null);
            },
          },
          h("h2", null, "既存行の同期を確認"),
          h(
            "p",
            null,
            "表示した列を社員管理・編成と双方向に同期します。既存の文字と書式はそのままです。",
          ),
          h(
            "div",
            { style: { overflow: "auto", maxHeight: "45vh" } },
            ...preview.table.rows.map(({ link }, r) => {
              if (!link) return null;
              const added = r >= table.rows.length;
              const cols = added
                ? [0, 1, 2, 3]
                : link.includes("g|")
                  ? [0, 1]
                  : link.includes("t|")
                    ? [1, 2]
                    : [1];
              return h(
                "p",
                { key: r },
                String(r + 1) +
                  "行 " +
                  (added ? "追加 " : "同期 ") +
                  cols
                    .map(
                      (c) =>
                        columnName(c) +
                        " " +
                        (preview.table.cells[cellKey(r, c)]?.text ?? ""),
                    )
                    .join(" ／ "),
              );
            }),
          ),
          btn("戻る", () => setPreview(null), { disabled: busy }),
          btn("紐付けて同期欄を追加", () => void linkRows(), {
            disabled: busy,
            primary: true,
          }),
        )
      : null,
    h(TopBar, { status, onTeams: () => setTeamsOpen(true) }),
    seeded
      ? h(
          "p",
          { className: "org-note" },
          "いまの役職・担当の仕事・プロジェクトから作った最初の表です。社員は、保存する前からこの表を読んで動いています。好きに直して「保存」を押すと、会社の記録になります。",
        )
      : null,
    h(
      "div",
      { className: "org-tools", role: "toolbar", "aria-label": "表の操作" },
      group(
        "",
        btn("保存", () => void save(), {
          primary: true,
          disabled: busy || !dirty,
        }),
        btn("元に戻す", undo, { disabled: past.length === 0 }),
        btn("やり直す", redo, { disabled: future.length === 0 }),
        btn("読み直す", reload, { disabled: busy }),
        dirty && message?.bad
          ? btn("最新と照合", () => void reconcile(), { disabled: busy })
          : null,
        !table.rows.some((row) => row.link === "directory")
          ? h(
              "div",
              null,
              btn("既存行を同期", () => void linkRows(), {
                disabled: busy || dirty || seeded || !asIs || Boolean(editing),
              }),
              btn(
                "同期欄だけ追加",
                () => {
                  if (
                    window.confirm(
                      "既存行を紐付けずに同期欄だけ追加します。追加後は既存行を指定できません。",
                    )
                  )
                    void save(true);
                },
                {
                  disabled: busy || dirty,
                },
              ),
            )
          : h(
              "span",
              null,
              "同期欄を保存すると社員管理も更新します。所属は既存名で異動、兼務は「兼務：チーム名」、改名は「改名：新名称」。",
            ),
      ),
      group(
        "行",
        btn("上に追加", actions.rowAbove, onlyAsIs),
        btn("下に追加", actions.rowBelow, onlyAsIs),
        btn("削除", actions.rowDelete),
        btn(
          "見出しにする",
          () => {
            change({ ...table, header: rowOf(selection.r1) });
            resetView();
          },
          { pressed: table.header === rowOf(selection.r1) },
        ),
      ),
      group(
        "列",
        btn("左に追加", actions.columnLeft),
        btn("右に追加", actions.columnRight),
        btn("削除", actions.columnDelete),
        btn("幅−", () => widen(-20)),
        btn("幅＋", () => widen(20)),
      ),
      group(
        "セル",
        btn("結合", actions.merge, onlyAsIs),
        btn("結合を解除", actions.unmerge, onlyAsIs),
        btn(
          "太字",
          () =>
            style({
              bold: !table.cells[cellKey(active.r, active.c)]?.bold,
            }),
          { pressed: table.cells[cellKey(active.r, active.c)]?.bold === true },
        ),
        btn("左", () => style({ align: null })),
        btn("中", () => style({ align: "center" })),
        btn("右", () => style({ align: "right" })),
        btn("下へコピー", () => change(fillDown(table, view, selection)), {
          title: "選んだ範囲の一番上の行を、下の行にコピーします（Ctrl+D）",
        }),
        btn("範囲を選ぶ", () => setExtending(!extending), {
          pressed: extending,
          title:
            "オンのあいだ、タップしたセルまで選ぶ範囲を広げます（スマホ用）",
        }),
      ),
      swatches("塗り", FILLS, (bg) => style({ bg })),
      swatches("文字色", INKS, (color) => style({ color })),
      sort || filtered
        ? group(
            "表示",
            btn("並べ替え・絞り込みを解除", resetView, { pressed: true }),
          )
        : null,
    ),
    h(
      "p",
      { className: "org-keys" },
      "矢印・Tab・Enter で移動／打つとそのまま書く（日本語も）／F2・ダブルクリックで直す／Alt+Enter でセル内改行／Ctrl+C・V で Excel と貼り合い／Ctrl+Z・Y／見出しの ▾ で並べ替え・絞り込み／右クリックで行・列",
    ),
    h(
      "div",
      { className: "org-bar" },
      h(
        "label",
        { className: "org-bar-name", htmlFor: "org-bar-text" },
        `${columnName(active.c)}${String(active.r + 1)}`,
      ),
      h("textarea", {
        id: "org-bar-text",
        ref: bar,
        className: "org-bar-text",
        rows: 2,
        value: editing ? editing.value : activeText,
        placeholder: "セルを選んで、ここに書きます",
        onFocus: () => {
          setPast((list) => [...list.slice(1 - HISTORY), table]);
          setFuture([]);
        },
        onChange: (event: { target: { value: string } }) =>
          change(setText(table, active.r, active.c, event.target.value), false),
        onKeyDown: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
          if (event.key === "Escape") sink.current?.focus();
        },
      }),
      scheduleLink && activeRepeat
        ? h(
            "a",
            {
              className: "org-btn org-schedule",
              href: scheduleLink,
              title:
                "権限と予定の画面で、この行の内容から予定を作ります（社員とプロジェクトはそこで選びます）",
            },
            `⏰ ${repeatText(activeRepeat)} で予定を作る`,
          )
        : null,
    ),
    message
      ? h(
          "p",
          {
            className: `org-message${message.bad ? " bad" : ""}`,
            role: message.bad ? "alert" : "status",
          },
          message.text,
        )
      : null,
    h(
      "div",
      { className: "org-scroll" },
      h(
        "div",
        { className: "org-sheet", ref: sheet },
        h(
          "table",
          { className: "org-grid", "aria-label": "組織表" },
          h(
            "colgroup",
            null,
            h("col", { style: { width: ROW_HEAD } }),
            ...table.columns.map((one, c) =>
              h("col", { key: c, style: { width: one.width } }),
            ),
          ),
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              h("th", { className: "org-corner" }),
              ...table.columns.map((_, c) =>
                h(
                  "th",
                  {
                    key: c,
                    className: `org-colhead${c >= selection.c1 && c <= selection.c2 ? " on" : ""}`,
                    onMouseDown: keepFocus,
                    onClick: () => {
                      if (editing) commit();
                      setAnchor({ r: 0, c });
                      setFocus({ r: last.r, c });
                    },
                  },
                  columnName(c),
                  h("span", {
                    className: "org-resize",
                    onPointerDown: (
                      event: ReactPointerEvent<HTMLSpanElement>,
                    ) => startResize(event, c),
                    // Letting go of a drag is a click; it is not choosing the column.
                    onClick: (event: ReactMouseEvent) =>
                      event.stopPropagation(),
                    "aria-hidden": true,
                  }),
                ),
              ),
            ),
          ),
          h(
            "tbody",
            null,
            ...view.map((r, vr) =>
              h(
                "tr",
                {
                  key: r,
                  style: table.rows[r]?.height
                    ? { height: table.rows[r]?.height }
                    : undefined,
                },
                h(
                  "th",
                  {
                    className: `org-rowhead${vr >= selection.r1 && vr <= selection.r2 ? " on" : ""}${r === table.header ? " header" : ""}`,
                    onMouseDown: keepFocus,
                    onClick: () => {
                      if (editing) commit();
                      setAnchor({ r: vr, c: 0 });
                      setFocus({ r: vr, c: last.c });
                    },
                  },
                  String(r + 1),
                  r === table.header
                    ? h("span", { className: "org-header-mark" }, "見出し")
                    : null,
                ),
                ...table.columns.map((_, c) => {
                  const key = cellKey(r, c);
                  if (covered.has(key)) return null;
                  const top = topLeft(vr, c);
                  const cell = table.cells[cellKey(top.r, top.c)];
                  const span = asIs
                    ? table.merges.find((one) => one.r === r && one.c === c)
                    : undefined;
                  const header = r === table.header;
                  const classes = [
                    "org-cell",
                    inside(vr, c) ? "in" : "",
                    vr === activeAt.current.r && c === activeAt.current.c
                      ? "active"
                      : "",
                    header ? "header" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  const sorted = sort?.c === c;
                  return h(
                    "td",
                    {
                      key: c,
                      className: classes,
                      "data-at": `${String(vr)},${String(c)}`,
                      rowSpan: span?.rows,
                      colSpan: span?.cols,
                      style: {
                        background: cell?.bg,
                        color: cell?.color,
                        fontWeight: cell?.bold ? 700 : undefined,
                        textAlign: cell?.align,
                      },
                      onMouseDown: keepFocus,
                      onPointerDown: (event: ReactPointerEvent<HTMLElement>) =>
                        pickCell(event, vr, c),
                      onPointerEnter: () => {
                        if (dragging.current) select({ r: vr, c }, true);
                      },
                      onDoubleClick: (event: ReactMouseEvent<HTMLElement>) => {
                        const touch =
                          !window.matchMedia("(pointer: fine)").matches;
                        if (touch || event.detail === 0) writeInBar();
                        else startEdit(true);
                      },
                      onContextMenu: (event: ReactMouseEvent<HTMLElement>) =>
                        openCellMenu(event, vr, c),
                    },
                    // A long cell shows its first lines; the bar shows all of it.
                    h("span", { className: "org-text" }, shownText(vr, c)),
                    !header &&
                      r > table.header &&
                      whenColumns.has(c) &&
                      shownText(vr, c).trim()
                      ? reading(shownText(vr, c))
                      : null,
                    header
                      ? h(
                          "button",
                          {
                            type: "button",
                            className: `org-filter${sorted || filters[c] ? " on" : ""}`,
                            "aria-label": `${columnName(c)}列の並べ替えと絞り込み`,
                            onMouseDown: keepFocus,
                            onPointerDown: (event: ReactPointerEvent) =>
                              event.stopPropagation(),
                            onClick: (event: ReactMouseEvent<HTMLElement>) => {
                              if (editing) commit();
                              const rect =
                                event.currentTarget.getBoundingClientRect();
                              setMenu({
                                kind: "filter",
                                c,
                                x: rect.left,
                                y: rect.bottom + 2,
                              });
                            },
                          },
                          sorted ? (sort.dir === 1 ? "▲" : "▼") : "▾",
                        )
                      : null,
                  );
                }),
              ),
            ),
          ),
        ),
        h("textarea", {
          ref: sink,
          className: `org-sink${editing ? " editing" : ""}`,
          "aria-label": `${columnName(active.c)}${String(active.r + 1)} に書く`,
          value: editing ? editing.value : "",
          rows: 1,
          spellCheck: false,
          autoComplete: "off",
          onKeyDown: onKey,
          onCompositionStart: () => {
            if (!editing) setEditing({ value: "", inPlace: false });
          },
          onChange: (event: { target: { value: string } }) =>
            setEditing({
              value: event.target.value,
              inPlace: editing?.inPlace ?? false,
            }),
          onBlur: () => {
            if (editing) commit();
          },
          onCopy,
          onCut,
          onPaste,
        }),
      ),
    ),
    menu?.kind === "filter"
      ? h(FilterMenu, {
          key: `filter-${String(menu.c)}`,
          menu,
          values: columnValues(table, menu.c),
          allowed: filters[menu.c],
          sort: sort?.c === menu.c ? sort.dir : null,
          onSort: (dir: 1 | -1 | null) => {
            setSort(dir ? { c: menu.c, dir } : null);
            setMenu(null);
          },
          onFilter: (allowed: readonly string[] | null) => {
            const next: Record<number, readonly string[]> = { ...filters };
            if (allowed) next[menu.c] = allowed;
            else delete next[menu.c];
            setFilters(next);
            setMenu(null);
            sink.current?.focus({ preventScroll: true });
          },
          onClose: () => setMenu(null),
        })
      : null,
    menu?.kind === "cell"
      ? h(
          Popup,
          { menu, onClose: () => setMenu(null), label: "セルの操作" },
          ...[
            ["上に行を追加", actions.rowAbove, asIs],
            ["下に行を追加", actions.rowBelow, asIs],
            ["行を削除", actions.rowDelete, true],
            ["左に列を追加", actions.columnLeft, true],
            ["右に列を追加", actions.columnRight, true],
            ["列を削除", actions.columnDelete, true],
            ["内容を消す", clear, true],
            ["結合", actions.merge, asIs],
            ["結合を解除", actions.unmerge, asIs],
          ].map(([label, run, can]) =>
            h(
              "button",
              {
                key: label as string,
                type: "button",
                className: "org-menu-item",
                disabled: !can,
                onClick: () => {
                  (run as () => void)();
                  setMenu(null);
                  sink.current?.focus({ preventScroll: true });
                },
              },
              label as string,
            ),
          ),
        )
      : null,
    teamsOpen
      ? h(TeamsPanel, {
          onClose: () => {
            setTeamsOpen(false);
            if (!dirty && !editing) void load();
            setTeamsDirty(false);
            sink.current?.focus({ preventScroll: true });
          },
          onDirty: setTeamsDirty,
        })
      : null,
  );
}

function Popup(props: {
  readonly menu: Menu;
  readonly label: string;
  readonly onClose: () => void;
  readonly children?: ReactNode;
}): ReactElement {
  const width = 260;
  const left = Math.max(
    8,
    Math.min(props.menu.x, window.innerWidth - width - 8),
  );
  const top = Math.max(8, Math.min(props.menu.y, window.innerHeight - 160));
  return h(
    "div",
    null,
    h("div", {
      className: "org-veil",
      onPointerDown: props.onClose,
      onContextMenu: (event: ReactMouseEvent) => {
        event.preventDefault();
        props.onClose();
      },
    }),
    h(
      "div",
      {
        className: "org-menu",
        role: "menu",
        "aria-label": props.label,
        style: {
          left,
          top,
          width,
          maxHeight: `calc(100dvh - ${String(top + 8)}px)`,
        },
        onKeyDown: (event: ReactKeyboardEvent) => {
          if (event.key === "Escape") props.onClose();
        },
      },
      props.children,
    ),
  );
}

/** A header's ▾: sort the column, or show only some of its values. */
function FilterMenu(props: {
  readonly menu: Menu;
  readonly values: readonly string[];
  readonly allowed: readonly string[] | undefined;
  readonly sort: 1 | -1 | null;
  readonly onSort: (dir: 1 | -1 | null) => void;
  readonly onFilter: (allowed: readonly string[] | null) => void;
  readonly onClose: () => void;
}): ReactElement {
  const [checked, setChecked] = useState<ReadonlySet<string>>(
    () => new Set(props.allowed ?? props.values),
  );
  const [query, setQuery] = useState("");
  const shown = props.values.filter((one) => !query || one.includes(query));
  const all = props.values.every((one) => checked.has(one));
  const toggle = (value: string) => {
    const next = new Set(checked);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setChecked(next);
  };
  return h(
    Popup,
    { menu: props.menu, onClose: props.onClose, label: "並べ替えと絞り込み" },
    h(
      "button",
      {
        type: "button",
        className: `org-menu-item${props.sort === 1 ? " on" : ""}`,
        onClick: () => props.onSort(1),
      },
      "▲ 昇順に並べ替え（あ→ん、A→Z）",
    ),
    h(
      "button",
      {
        type: "button",
        className: `org-menu-item${props.sort === -1 ? " on" : ""}`,
        onClick: () => props.onSort(-1),
      },
      "▼ 降順に並べ替え",
    ),
    props.sort
      ? h(
          "button",
          {
            type: "button",
            className: "org-menu-item",
            onClick: () => props.onSort(null),
          },
          "並べ替えを解除（元の順）",
        )
      : null,
    h("hr", { className: "org-menu-line" }),
    h("input", {
      type: "search",
      className: "org-menu-search",
      placeholder: "値を探す",
      value: query,
      "aria-label": "値を探す",
      onChange: (event: { target: { value: string } }) =>
        setQuery(event.target.value),
    }),
    h(
      "label",
      { className: "org-menu-check" },
      h("input", {
        type: "checkbox",
        checked: all,
        onChange: () => setChecked(all ? new Set() : new Set(props.values)),
      }),
      "（すべて）",
    ),
    h(
      "div",
      { className: "org-menu-values" },
      ...shown.map((value) =>
        h(
          "label",
          { key: value || "(空白)", className: "org-menu-check", title: value },
          h("input", {
            type: "checkbox",
            checked: checked.has(value),
            onChange: () => toggle(value),
          }),
          value || "（空白）",
        ),
      ),
    ),
    h(
      "div",
      { className: "org-menu-actions" },
      h(
        "button",
        { type: "button", className: "org-btn", onClick: props.onClose },
        "キャンセル",
      ),
      h(
        "button",
        {
          type: "button",
          className: "org-btn primary",
          disabled: checked.size === 0,
          onClick: () => props.onFilter(all ? null : [...checked]),
        },
        "OK",
      ),
    ),
  );
}

function TopBar(props: {
  readonly status: string;
  readonly onTeams: () => void;
}): ReactElement {
  return h(
    "header",
    { className: "org-top" },
    h("a", { className: "org-back", href: "/" }, "← オフィス"),
    h("h1", { className: "org-title" }, "組織表"),
    h("span", { className: "org-status" }, props.status),
    h(
      "button",
      {
        type: "button",
        className: "org-btn org-teams-open",
        title: "チームとリーダーを決めます",
        onClick: props.onTeams,
      },
      "チーム",
    ),
    h("a", { className: "org-back", href: "/permissions" }, "権限と予定 →"),
    h(
      "p",
      { className: "org-lead" },
      "誰が・どのプロジェクトで・何を・どれくらいやるかを、仕事の種類を問わず自由な形で書く表です。社員はこの表を書かれたままの形（結合や色も）で読み、自分と仲間の役割をつかんで動きます。書き換えられるのは社長と、社長が頼んだ社員だけです。表に書いても承認にはなりません。外への発信を任せることと、時間で始まる予定は「権限と予定」で決めます。",
    ),
  );
}

/** A column's name that says when: 「頻度・時刻」「予定」「いつ」. */
const WHEN_HEADER = /頻度|時刻|予定|スケジュール|いつ/u;

/** How a cell in such a column reads as a schedule, under its text. */
function reading(text: string): ReactElement {
  const repeat = readRepeat(text);
  return h(
    "span",
    {
      className: `org-reading${repeat ? "" : " bad"}`,
      title: repeat
        ? "予定として読むとこうなります。予定は「権限と予定」で作ります。"
        : "予定としては読めません（例: 毎日 21:00、平日 9:00、毎週月曜 9:00、3時間ごと）",
    },
    repeat ? `⏰ ${repeatText(repeat)}` : "⏰ 読めません",
  );
}

function group(label: string, ...children: ReactNode[]): ReactElement {
  return h(
    "div",
    { className: "org-group", role: "group", "aria-label": label || "保存" },
    label ? h("span", { className: "org-group-name" }, label) : null,
    ...children,
  );
}

function btn(
  label: string,
  onClick: () => void,
  options: {
    readonly primary?: boolean;
    readonly disabled?: boolean;
    readonly pressed?: boolean;
    readonly title?: string;
  } = {},
): ReactElement {
  return h(
    "button",
    {
      key: label,
      type: "button",
      className: `org-btn${options.primary ? " primary" : ""}${options.pressed ? " pressed" : ""}`,
      disabled: options.disabled,
      "aria-pressed":
        options.pressed === undefined ? undefined : options.pressed,
      title: options.title,
      onClick,
    },
    label,
  );
}

function swatches(
  label: string,
  colours: readonly string[],
  pick: (colour: string | null) => void,
): ReactElement {
  return group(
    label,
    h(
      "button",
      {
        key: "none",
        type: "button",
        className: "org-swatch none",
        title: `${label}なし`,
        "aria-label": `${label}なし`,
        onClick: () => pick(null),
      },
      "×",
    ),
    ...colours.map((colour) =>
      h("button", {
        key: colour,
        type: "button",
        className: "org-swatch",
        style: { background: colour },
        title: colour,
        "aria-label": `${label} ${colour}`,
        onClick: () => pick(colour),
      }),
    ),
    h("input", {
      key: "pick",
      type: "color",
      className: "org-picker",
      "aria-label": `${label}を選ぶ`,
      onChange: (event: { target: { value: string } }) =>
        pick(event.target.value),
    }),
  );
}
