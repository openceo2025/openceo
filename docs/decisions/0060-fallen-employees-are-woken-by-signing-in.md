# 0060. ログインが切れた社員は倒れ、起こすとログインし直す

- Status: Accepted
- Date: 2026-10-10
- Relates to: [0049](0049-owner-room-and-company-through-mind-atlas.md)、[0057](0057-phone-on-the-home-wifi.md)、[0059](0059-employees-work-in-mind-atlas.md)
- Supersedes: none

## Context

Claude Code の月額プラン（Anthropic）のログインは、よく切れます。切れると、社員に話しかけても「ログインが切れています」で失敗します。直すには、PC のターミナルで `claude auth login` を実行するしかありませんでした（2026-10-10、所有者）。

所有者の希望は次のとおりです。

- ログインが切れていたら、その社員はオフィスで倒れている。
- 倒れている社員には「話しかける」の代わりに「起こす」を出す。押すと、ログインし直しを OpenCEO の上でできる。
- Mind Atlas には VPS 版（mind-atlas.org）もある。社員がそちらを間違えて使わないようにする。

`claude auth login` は、ログイン用の URL を出したあと、ログインのページに出るコードの貼り付けを待ちます。ページの戻り先は platform.claude.com のコード表示ページです。なので、ログインはどのブラウザでもでき、スマホからもできます（2026-10-10 に確認）。

## Decision

### 1. 倒れている

`EmployeeView.fallen` を足します。対象は、派遣元が Anthropic（月額プラン）で、道具が Claude Code の社員だけです。次のどちらかなら倒れています。

- Mind Atlas に聞くと、Claude Code Pro にログインしていない（`GET /api/claude-auth/status`、80 秒ごと）。
- 最後の会話が「ログインが切れている」で失敗していて、その後にログインし直していない。ログインし直した時刻は、次の遅いほうです。
  - OpenCEO で起こした時刻
  - Mind Atlas が返す、ログイン情報が最後に書き換わった時刻（ターミナルでログインし直した場合も含む）

2つ目が要るのは、取り消された（revoked）ログインは、使うまでは「ログインしている」と答えるからです。

- 倒れている社員は、床に横たわって描きます。名前の後ろに「（倒れている）」と出ます。
- 倒れている社員には話しかけられません。サーバーも断ります。

### 2. 起こす

- 倒れている社員の会話では、「話しかける」の代わりに「起こす」を出します。
- 起こすと、会社のサーバーが Mind Atlas のログインの中継（`POST /api/claude-auth/login`、Mind Atlas `claude-login-relay.mjs`）を始め、ログイン用の URL を返します。
- 社長は「ログインのページを開く」でログインし、最後に出るコードを「コードを貼る」から送ります。コードは Mind Atlas がそのまま `claude auth login` に渡します。どこにも保存せず、記録にも残しません。
- ログイン情報が書き換わったときだけ、成功とします。
- Claude のログインは PC で1つなので、起こすと月額の Claude の社員は全員起きます。
- URL は Claude のページ（`claude.com` / `claude.ai`）のものだけを通します。

### 3. Mind Atlas はローカル版だけ

- 社員への指示に、次を書きます。「Mind Atlas はこの PC で開いているローカル版だけを、mind_atlas の道具で使う。mind-atlas.org（VPS）、そのサーバーへの SSH、Mind Atlas のデプロイや運用のスキルは、社長に頼まれない限り使わない」。Mind Atlas の MCP の説明にも、同じことを書きます。
- ブリッジへの接続先は、これまでどおりこの PC の中だけです（`loopbackOrigin`）。机の PC が開く Mind Atlas も、この PC のアドレスだけです。
- 公開版の Mind Atlas の画面は、社員の書き込みを反映しません（公開版ではリンクが動かない。ADR 0059）。

## Consequences

- 倒れているかどうかの確認は 80 秒おきです。切れた直後の1回目の会話は失敗し、そのあと倒れます。
- 起こしている途中のログインは、10 分で切れます。
- 社員への指示で VPS を使わせないのは、約束であって仕組みではありません。Claude Code の社員は、承認の要る道具（SSH など）を OpenCEO が自動で断るので、実際には使えません。Codex の社員は読み取り専用です。

## Verification

- Mind Atlas `npm run verify:agent-runtime`: ログインの中継が URL を渡し、コードをそのまま渡し、ログイン情報が書き換わったときだけ成功とすること。
- `pnpm --filter @openceo/integration-company run test`:
  - ログインしていなければ、月額の Claude の社員だけが倒れること。倒れている社員には話しかけられないこと。
  - 取り消されたログインで失敗した社員は、起こすまで倒れていること。まちがったコードでは起きないこと。
  - ターミナルでログインし直しても起きること。
- `pnpm --filter @openceo/web run test`: 倒れている社員が「（倒れている）」と出ること。「起こす」から URL を開いてコードを送ると起きること。
- 2026-10-10 の本物の確認:
  - Mind Atlas の状態は `loggedIn: true` で、ログイン情報の書き換え時刻も返った。
  - 社長がターミナルでログインし直す前の失敗で倒れていたケイは、書き換え時刻を見る判定に直したあと、起きた。
  - 「起こす」で、Claude のログインの URL が返った（ログイン自体は完了させていない）。
