# 0203. 本社 Duet 窓口で、渡された画像だけを R10 で読む

Accepted · CO-217。[0196 の専用窓口](0196-duet-window.md)と [0201 の表示専用記録](0201-duet-display-usage.md)に、登録済み接続担当が依頼時に一度だけ使う CLI を足す。本社の成人会社のみ。起動方法、既存の手渡し、Dot、子供部屋、サーバーの認可条件は変えない。

## なぜ画面を操作しないか

[Anthropic Consumer Terms §3.7](https://www.anthropic.com/legal/consumer-terms) の制約を踏まえ、Duet サイトを自動で閲覧・取得・起動・操作しない。API キーや別の有料枠への切替もしない。対象は**正当に提供済みのローカル資料**。画面の出所・アカウント・専用枠の適用は画像から証明できない。ログイン情報、URL の取得、全画面キャプチャ、Gmail へのアクセスもない。

OpenCEO が認識するスタンドアロン R10 の `r10.ocr.windows_ocr.WindowsOcr(language="ja").read(PIL.Image)` だけを使う。R10 Astra・Studio 投稿口・ローカルモデル・別 OCR への代替はない。OS の画面・入力・GPU を占有せず、ペット・常駐・基盤予約は不要。これを実画面操作のための予約とみなしてはならない。

## 合成検査（会社・ブラウザ・ネット接続不要）

Windows の通常の PowerShell で開発フォルダに移動する。R10 が既に使う Python（Pillow、winsdk、日本語の Windows OCR）が必要。未導入なら `ocr-unavailable` で止まり、インストールや代替を行わない。以下の `$r10` だけ、担当が確認した R10 本体のローカルフォルダを指定する。通常 checkout の隣の `r10` が既定。専用 worktree では明示する。

```powershell
$env:OPENCEO_R10_DIR = (Resolve-Path -LiteralPath $r10).Path
$env:OPENCEO_PYTHON = (Get-Command python.exe).Source
node scripts/duet-r10.mjs sample
```

`synthetic-only` は、メモリで描いた正常な金額が一致し、似た金額を2行入れた画像を拒否した意味。実アカウントの証拠ではない。次は小さい PNG をメモリだけに生成し、実物の R10 で4種類を再現する。3種類で `candidate-only`（合成値 1234 / 50000 米セント）、`mixed` のみ `ocr-unreadable` が期待値。OS やフォントの違いで誤認すれば、そのまま保留とする。

```powershell
foreach ($kind in 'good','reset','inline','mixed') {
  $img = node scripts/duet-r10.mjs "fixture-$kind" | ConvertFrom-Json
  if (-not $img.ok) { throw '合成画像を作れません' }
  @{png=$img.png} | ConvertTo-Json -Compress | node scripts/duet-r10.mjs read
}
```

自分で合成画像を見たい場合のみ、上記の `$img.png` を `[Convert]::FromBase64String($img.png)` で戻せる。合成以外は記録しない。`read` は候補値を返すだけで、専用場所、アカウント、依頼、金額記録には一切触れない。

## 接続担当による単発の使い方

1. 正しいアカウント・公式利用状況で合法的に提供された資料から、「Claude Duet クレジット」の見出しとその金額行だけを PNG にする。任意で見出しと金額の間に正確な月日＋時刻のリセット表示を1行（または見出し末尾）含められる。この表示の年・タイムゾーンは推定しない。OCR で読んだリセット表示は権限・時刻の根拠に**使わない**。違う枠、複数金額、見出し欠落、曖昧な記号、書式違いでは保留。PNG は 768 KiB 以下、幅32～1600、高さ24～512、60万画素以内、静止画のみ。
2. 接続担当が、登録した両サービスのアカウントと、対象の専用枠・金額・次の週リセット・特典の終了・24時間枠・対象の本人内コーディング（依頼の場合）を OCR の答えとは独立に照合する。画像だけ、自動生成した「確認」、自己申告の概算は不可。担当の確認後、画像のバイト列とその SHA-256 を紐付ける。照合値は画像の取り違え検知だけで、誰が資料を提供したかは認証しない。撮影時刻の付け直しは禁止。
3. **表示だけ**なら、下の `check` の `id`、`duet`、`nativeCodingOnly` に `null` を指定して `display`。依頼を探さず、使用量だけを更新する。**特定の依頼**なら既存の `duet-relay … peek` が返した pending の ID についてのみ、その ID に結び付けた新しい資料で `prepare`。下記コマンドの `$json` は登録した担当がメモリ内でシリアライズした UTF-8 の入力。会社・接続先の鍵や個人パス、原文を引数・ログに出さない。

```powershell
[Console]::OutputEncoding = $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$json | node scripts/duet-r10.mjs $folder $alias display
# 別の操作。先に対象IDを確認した場合だけ。生の依頼を画面・ログへ出さない。
$packet = $json | node scripts/duet-r10.mjs $folder $alias prepare $id | ConvertFrom-Json
```

入力は `{"png":"PNGバイトの標準base64","check":{...}}`。`check` の全項目は次のとおり。余分な項目は不受理。

| 項目                             | 照合する事実                                                                                                                                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| account, id                      | 社長登録の宛先別名と同じ依頼 UUID。表示だけなら ID は null                                                                                                                                                                     |
| source, duet                     | 公式利用画面 https://claude.ai/settings/usage または https://claude.ai/new#settings/usage 。依頼時の本人は https://claude.ai/duet 、表示だけなら null                                                                          |
| accountMatched, nativeCodingOnly | 同じ登録アカウントの照合済みは true。依頼時は本人専用の通常対象経路と確認した場合だけ true。表示だけなら後者は null                                                                                                            |
| capturedAt, checkedAt            | 受け取った画像の取得時刻と担当が独立照合した時刻。UTC ISO 8601、両方とも未来でなく60秒未満、前者は後者より後ではない。受付には**古い方の画像の時刻**を使う                                                                     |
| imageSha256                      | 照合対象 PNG の小文字 SHA-256。候補値ではなく画像のバイト列に対応                                                                                                                                                              |
| used, limit                      | 担当が独立に確認した使用額・上限。米セント整数。R10 と一致しなければ止まる                                                                                                                                                     |
| resetsAt, expiresAt              | 別途確かめた週次リセット・特典終了時刻。UTC ISO 8601。画面が不十分なら推定しない                                                                                                                                               |
| expanded, day                    | 未展開時は false と "unknown"。展開して記載がない場合は true と "not-shown"。適用なしを**別途明確に確認**した場合だけ true と "confirmed-not-applicable"。枠があれば true と `{"remaining":米セント整数,"resetsAt":"UTC時刻"}` |

供給元が確かでない資料や再起動前の資料は使わない。R10 は固定ローカルの信頼済みインストールから起動し、ブラウザ・秘密・会社接続の情報を渡さず、OCR テキストや画像を保存しない。日付・本人・出所は画面資料の外側で担当が確認する事項であり、OCR の出力だけで自動収集や認可はできない。

## 何が返るか

- `display-only` は表示だけ。`not-shown`、`unknown`、適用なし、残り0は別。`busy` なら申告中の依頼に触れず終了。
- `prepare` は同じ専用窓口の世代に固定し、`peek → observe → take`。本文は最後の1回だけ。表示用資料を流用しない。日次不明・表示なし、金額不一致、観測中に60秒経過、会社／席／登録先／期限／権限違いは渡さない。確認できた専用残0・期限切れも受け渡さない。新しい依頼・自動ジョブは作らない。
- `reserved` のみ、元の ID、`validUntil`、既存形式の `draft` を呼出元（登録済み担当）へその1回だけ返す。宛先・CC・BCC・添付はすべて空。**Gmail に作成済み、Duet が起動・受理済み、専用額への課金確定のいずれも意味しない。** 実際の下書き作成直前に期限と対象を再確認し、送信はしない。`unknown`、`waiting`、タイムアウト等は同じ ID の `peek` で照合し、再発行しない。原本・返信下書き・本人会話を同一 ID/nonce で確認する `created` / `reply` は従来の窓口のまま。
- 実 Gmail の操作、本人への合図、正式な起動イベントとの配線はこの段階の対象外。既存 Studio 投稿ポートでは Gmail 下書きは扱わない。次段で公式に許可された接続が用意できるまで、これを全自動の往復として扱わない。
