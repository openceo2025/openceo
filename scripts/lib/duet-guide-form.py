"""Local, single-use owner form. Never captures a screen, fetches a URL or saves material."""
import base64
import ctypes
import json
import os
import re
import stat
import sys
import time
from datetime import datetime, timezone
from pathlib import Path


def utc(seconds):
    return datetime.fromtimestamp(seconds, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def instant(text):
    # Local OS time zone only when explicitly selected; an offset may be given per field.
    value = text.strip()
    for fmt in ("%Y-%m-%d %H:%M %z", "%Y-%m-%d %H:%M"):
        try:
            d = datetime.strptime(value, fmt)
            return utc(d.astimezone(timezone.utc).timestamp())
        except ValueError:
            pass
    raise ValueError("date")


def dollars(s):
    if not re.fullmatch(r"(?:0|[1-9][0-9]{0,7})(?:\.[0-9]{1,2})?",s.strip()):
        raise ValueError("amount")
    return s.strip()


MAX_IMAGE = 768 * 1024
DEVICE_NAMES = frozenset(
    {"CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"}
    | {prefix + digit for prefix in ("COM", "LPT") for digit in "0123456789¹²³"}
)
BAD_COMPONENT = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def image_stat(path):
    # Start at the drive root. Do not follow any reparse point or walk through it.
    for entry in (*reversed(path.parents), path):
        info = entry.lstat()
        attributes = getattr(info, "st_file_attributes", None)
        if attributes is None or attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("file")
        if entry != path and not stat.S_ISDIR(info.st_mode):
            raise ValueError("file")
    return info


def image_file(name):
    # Tk may use C:/... while Windows normally uses C:\... .
    # Check raw components before Path can hide dot segments or separators.
    if os.name != "nt" or not re.fullmatch(r"[A-Za-z]:[/\\]", name[:3]):
        raise ValueError("file")
    for component in name[3:].split(name[2]):
        if (
            not component
            or component.endswith((".", " "))
            or BAD_COMPONENT.search(component)
            or component.partition(".")[0].rstrip(" ").upper() in DEVICE_NAMES
        ):
            raise ValueError("file")
    p = Path(name)
    if (
        not p.is_absolute()
        or p.suffix.lower() != ".png"
        or ctypes.windll.kernel32.GetDriveTypeW(ctypes.c_wchar_p(p.anchor)) != 3
    ):
        raise ValueError("file")
    st = image_stat(p)
    if (
        not stat.S_ISREG(st.st_mode)
        or not st.st_dev
        or not st.st_ino
        or st.st_nlink != 1
        or not 24 <= st.st_size <= MAX_IMAGE
    ):
        raise ValueError("file")

    def ident(s):
        return (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_nlink)

    if not 0 <= time.time() - st.st_mtime < 60:
        raise ValueError("old")
    with p.open("rb") as stream:
        if ident(os.fstat(stream.fileno())) != ident(st):
            raise ValueError("file")
        image = stream.read(MAX_IMAGE + 1)
        if ident(os.fstat(stream.fileno())) != ident(st):
            raise ValueError("file")
    if (
        ident(image_stat(p)) != ident(st)
        or len(image) != st.st_size
        or not image.startswith(b"\x89PNG\r\n\x1a\n")
    ):
        raise ValueError("file")
    if not 0 <= time.time() - st.st_mtime < 60:
        raise ValueError("old")
    return base64.b64encode(image).decode("ascii"), utc(st.st_mtime)


def form_copy(labels):
    if (
        labels.keys() != {"gmail", "authorized", "displayOnly"}
        or any(type(x) is not bool for x in labels.values())
        or (labels["displayOnly"] and (labels["gmail"] or labels["authorized"]))
    ):
        raise ValueError("input")
    independent = "公式欄を展開して額・期限・24時間表示をOCRとは別に読み、同じ欄の新しい画像を選びます。"
    if labels["displayOnly"]:
        return (
            "OpenCEO｜Duet専用残額の表示だけ更新",
            "登録したDuet本人の公式専用枠を確認。" + independent,
            "残額が0でも表示の記録だけです。依頼は取得・受理・拒否せず、Gmailにも接続しません。",
        )
    return (
        "OpenCEO｜Duetの利用枠をこのPCで確認",
        "登録したDuet本人・専用枠の対象内コーディング（別枠や転送なし）を確認。" + independent,
        "既存の認可済み接続で、条件がそろった同じ依頼を宛先なし下書きに一度だけ渡せます（メールは送信しません）。"
        if labels["authorized"] else "この席からはGmail認可を使いません。残額があっても表示用の記録のみにし、依頼の取得・送出はしません。",
    )


def main(labels):
    import tkinter as tk
    from tkinter import filedialog, ttk
    title, acknowledgement, scope = form_copy(labels)
    root=tk.Tk();root.title(title);root.resizable(True,True)
    frame=ttk.Frame(root,padding=12);frame.pack(fill="both",expand=True);frame.columnconfigure(1,weight=1)
    result=None;row=0
    def line(s):
        nonlocal row
        ttk.Label(frame,text=s,wraplength=605,justify="left").grid(row=row,column=0,columnspan=2,sticky="w",pady=3);row+=1
    def field(s,choices=None):
        nonlocal row
        ttk.Label(frame,text=s).grid(row=row,column=0,sticky="w",padx=(0,8))
        var=tk.StringVar()
        w=(ttk.Combobox(frame,textvariable=var,values=choices,state="readonly",width=32) if choices else ttk.Entry(frame,textvariable=var,width=35))
        w.grid(row=row,column=1,sticky="ew",pady=2);row+=1
        return var
    line("1. 登録した本人の公式「Claude Duet クレジット」を確認。OCRの結果を見ずに、画面から独立に読んだ値を入力してください。")
    source=field("確認した公式の利用状況画面",["https://claude.ai/settings/usage","https://claude.ai/new#settings/usage"])
    principal=field("登録先Gmailの主アドレス（このPC内の一致確認だけ）") if labels["gmail"] else None
    amount=field("週次の使用額（米ドル）");limit=field("週次の上限（米ドル）")
    line("日時は YYYY-MM-DD HH:MM。各欄の時刻がこのPCと異なる地域なら、末尾に +09:00 などの明示オフセットを付けてください。")
    reset=field("週次リセット");end=field("特典期限")
    day=field("展開した24時間枠",["まだ確認できない","表示なし（展開して確認）","適用なし（独立に明示確認）","残額とリセットを確認"])
    day.set("まだ確認できない");remaining=field("24時間の残額（米ドル、枠ありの場合）");day_reset=field("24時間リセット（枠ありの場合）")
    agree=tk.BooleanVar()
    tk.Checkbutton(frame,text=acknowledgement,variable=agree,wraplength=600,justify="left").grid(row=row,column=0,columnspan=2,sticky="w",pady=3);row+=1
    line("2. 個人情報を含まない、この1分以内に新規保存した小さなPNGを選びます。ID・時刻・検算は自動。画像はWebやメールへ送りません。")
    line(scope)
    error=tk.StringVar();ttk.Label(frame,textvariable=error,foreground="#982b21",wraplength=590).grid(row=row,column=0,columnspan=2,sticky="w");row+=1
    def submit():
        nonlocal result
        if not agree.get() or not source.get() or (principal and not principal.get().strip()):
            error.set("出所・登録した本人・独立した額の確認が必要です。");return
        try:
            used=dollars(amount.get());cap=dollars(limit.get());resets=instant(reset.get());expires=instant(end.get())
            modes={"まだ確認できない":"unknown","表示なし（展開して確認）":"not-shown","適用なし（独立に明示確認）":"confirmed-not-applicable"}
            daily=modes.get(day.get())
            if daily is None:daily={"remaining":dollars(remaining.get()),"resetsAt":instant(day_reset.get())}
        except ValueError:
            error.set("米ドルの数値、週次・特典・24時間の日時とタイムゾーンを確認してください。");return
        checked_at=utc(time.time())  # Confirmation precedes image selection and OCR; do not refresh it after waiting.
        name=filedialog.askopenfilename(parent=root,title="直前の専用枠の小さなPNGだけを選ぶ",filetypes=[("PNG","*.png")])
        if not name:return
        try: png,capture=image_file(name)
        except (OSError,ValueError):
            error.set("このPCのローカルディスクの新しいPNG（1分未満・768 KiB以内、リンク不可）を確認してください。");return
        result={"png":png,"capturedAt":capture,"checkedAt":checked_at,"source":source.get(),"identity":True,"independent":True,
                "principal":principal.get().strip() if principal else "","used":used,"limit":cap,"resetsAt":resets,"expiresAt":expires,"expanded":True,"day":daily}
        root.destroy()
    tk.Button(frame,text="独立確認を確定し、PNGを選ぶ",command=submit).grid(row=row,column=0,sticky="w")
    tk.Button(frame,text="取消",command=root.destroy).grid(row=row,column=1,sticky="e")
    root.after(480000,root.destroy);root.mainloop()
    return result


if __name__=="__main__":
    try:
        labels=json.loads(sys.stdin.buffer.read(120).decode("utf-8"))
        sys.stdout.buffer.write(json.dumps(main(labels),ensure_ascii=True,separators=(",",":")).encode("ascii"))
    except Exception:
        sys.exit(1)
