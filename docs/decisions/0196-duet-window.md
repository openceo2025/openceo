# 0196. 成人会社の Duet 画面照合窓口

Accepted · CO-208。ADR 0195 の API 証拠とは独立した経路。社長の許可に基づき、指定した接続担当が二つの画面で確認した内容を扱う。画面の申告は作者の暗号学的証明ではない。実在しない Gmail ID は付けない。回答は未検証の同僚の発言。

## 社長の登録

Windows の通常会社で本人モードにし、Duet の席で「Duet 専用の下書き窓口」を開く。ローカルアプリデータ直下に用意した空の非共有フォルダ、個人情報を含まない接続先別名（英数字、_、-）、期限、許可する依頼を確認し登録する。別名は同じ Gmail と Duet の組を指し、接続担当が両画面で照合する。誤りや不明があれば止める。

- 公開可能な完全一致の文を1行1件、最大30件登録できる。別に、在籍中の同室の内部社員1名を名前で指定し、IDに固定して新しい依頼を継続許可できる。許可は併用可。名前の変更による別人への付け替えはしない。
- 社長の明示指定で、個別の社員名に代えて「社長と登録時点の同室の在籍内部社員全員」を選べる。許可は期限付きで登録時の内部社員IDに固定し、後からの採用者を含めない。「公開用実装：TypeScriptで、空の配列なら0を返し、その他は数値の合計を返す関数をテスト付きで実装してください」など、一般化した短い要件文も対象。公開用と書くだけでは許可されない。最長一致で技術語や接続語を順に読み、未知の語・固有名詞・業務データは保留する。
- 個別の継続許可は「公開用実装：Pythonで配列の平均を計算する関数を実装」「公開用動作確認：43+17」のような短い定型文のみ。duet-window.ts の publicTask の技術語の組み合わせ、または各1〜3桁の二項四則演算に限定する。任意のコードや自由文、機密、個人情報、別室、承認、外部操作は渡さない。範囲外は窓口から取得できず、手渡し用の依頼として区別する。個々のID・依頼元・本文・席・許可範囲の一致を取り出し時にも確認する。
- 停止中は再起動しても停止。再開や通常起動は ADR 0187 の所有者・会社・専用場所・共有・ACL・前プロセス・世代検査を使い、新しい鍵で開く。既存のファイル名は共通だが Duet 印と通信形式を分離する。専用場所を Dot と共用しない。同じ Windows ユーザーの他プログラムからの完全隔離ではない。期限切れ・解除後は取り出せない。未解決の依頼を残して解除すると照合不能になり得る。再発行禁止。鍵やファイルを移動・削除しない。

## 接続担当専用 CLI

プロジェクト直下で Node の対応版を使う。下記の変数には専用場所、別名、peek が返した ID を入れる。入力 JSON は UTF-8 の標準入力のみ。履歴やログに実データを残さない。出力は JSON、ok が真のときだけ次に進む。会社 HTTP は観測・受取・画面照合に使えない。

```powershell
node scripts/duet-relay.mjs $folder $alias peek
$usage | node scripts/duet-relay.mjs $folder $alias observe $id
node scripts/duet-relay.mjs $folder $alias take $id
$created | node scripts/duet-relay.mjs $folder $alias created $id
$reply | node scripts/duet-relay.mjs $folder $alias reply $id
```

1. peek は本文なし。empty なら終了。pending なら本人と利用画面を照合する。unknown は作成不明、waiting は作成確認済み。いずれも再作成せず、返された request と reply の完全な件名だけで同一案件を照合する。
2. observe の例は合成値。米セント整数と UTC。公式使用量の専用枠だけを使う。day は適用なし確認済みの場合だけ "none"、制限ありなら下の形。本人内の通常対象、期限、週次、24時間制限、アカウントが不明なら取得しない。推定や別枠は禁止。表示は概算で課金経路を保証しない。observed は入力の記録のみ。refused は拒否確定。画面担当の前回確認は手動観測と分けて右欄に表示する。

```json
{
  "source": "https://claude.ai/settings/usage",
  "duet": "https://claude.ai/duet",
  "at": "2030-01-01T00:00:00Z",
  "used": 20,
  "limit": 100,
  "resetsAt": "2030-01-03T00:00:00Z",
  "expiresAt": "2030-01-05T00:00:00Z",
  "day": { "remaining": 10, "resetsAt": "2030-01-02T00:00:00Z" }
}
```

3. take は同じIDに新しい観測が必要。reserved で draft の subject と text、空の to、cc、bcc、attachments を一度だけ返す。validUntil は Unix ミリ秒で、60秒・各リセット・特典終了・許可期限の最短。作成前に再確認。期限後は使わない。不明時は peek で確認し、再作成しない。
4. created は {"request":D}。D は画面で読み直した subject、text、to、cc、bcc、attachments、state（"draft"）、count（1）だけ。全宛先と添付は空配列必須。原本の完全一致が必要。送信・削除・転送禁止。
5. reply は {"request":D,"reply":R,"conversation":{"url":"https://claude.ai/duet","subject":S,"text":T}}。D は再確認した原本、R は別の返信下書きで D と同じ構造。S と T は独立して本人の会話で確認した返信件名と本文。返信件名は OpenCEO Duet Reply、依頼ID、nonce を半角空白で連結。先頭行は OpenCEO claude-duet 依頼ID 回答（または拒否）、次行から回答。二面の件名・本文は完全一致が必要。answered または refused で確定し、依頼元に一度通知する。

この段階は接続担当の呼び出しで動く。ブラウザ操作、Gmail API、Claude への入力、常駐、定期処理は追加しない。親の実測報告と開発側の隔離 fake を区別し、実運用の認可・画面・反映速度・本人性は未検証。
