# 0121. このPCで動くモデルを、社員の派遣元にする（LM Studio・llama.cpp）

- Status: Accepted
- Date: 2026-10-31
- Relates to: [0038](0038-personas-agencies-and-employments.md)、[0079](0079-models-access-and-erasing.md)
- Note: 2026-10-31 にブランチ `claude/local-models` で 0107・CO-081 として書いたが、同じ番号を別の決定（頭の上の文字）が先に使ったので、2026-11-06 に main へ入れるとき 0121・CO-097 に付け直した。

## Context

社長の 2026-10-31 の依頼です。

- unsloth の DeepSeek-V4.1-Flash-1017 GGUF を、この PC に入れる。
- LM Studio と llama.cpp から使えるようにする。
- OpenCEO の社員も、そのモデルで働けるようにする。

確かめたこと（確認日 2026-10-31）:

- LM Studio（0.4.x）と llama.cpp の llama-server（b12020）は、どちらも Anthropic の messages API（`/v1/messages`）に答えます。使えるモデルは `/v1/models` に並びます。
- OpenCEO の社員は、Mind Atlas の中継から Claude Code を動かして話します。DeepSeek の社員も、接続先（`baseUrl`）を DeepSeek の Anthropic 互換の窓口に替えて、同じ道で話しています。
- それまで OpenCEO には、このPCのモデルを選ぶ道がありませんでした。

## Decision

1. **派遣元を2つ足します。** 「このPC（LM Studio）」（`local-lmstudio`）と「このPC（llama.cpp）」（`local-llamacpp`）です。
   - 支払いは `none`（電気代だけ）です。
   - 道具は Claude Code だけです。接続先をこのPCのサーバーに替えて、DeepSeek と同じ道で動かします。
2. **接続先** は、LM Studio が `http://127.0.0.1:1234`、llama-server が `http://127.0.0.1:8080` です。どちらも、それぞれの既定のポートです。
   - 環境変数 `OPENCEO_LMSTUDIO_URL` と `OPENCEO_LLAMACPP_URL` で変えられます。
3. **モデルの一覧** は、OpenCEO がそのサーバーの `/v1/models` を読んで作ります（`HttpLocalModels`）。
   - 既定のモデルはありません。サーバーは、頼まれた名前のモデルを読み込んで答えるからです。社長は一覧から1つ選びます。
   - サーバーが動いていなければ、選べるモデルはなく、「サーバーを起動してから選んでください」と出します。
   - 埋め込み用のモデル（名前に embed を含むもの）は、話せないので並べません。
4. **会話を始める前** に、接続先が決まっていること、モデルが選ばれていることを確かめます。足りなければ、会話は理由を書いて失敗にします。
5. **Mind Atlas の中継**（別のリポジトリ、`claude/local-models` ブランチ）にも、次の3つを足しました。
   - 接続先がこの PC（127.0.0.1・localhost・[::1]）なら、社長の Anthropic や DeepSeek の鍵は渡しません。代わりに `local` という仮の値を渡します。
   - Claude Code の裏の呼び出し（haiku・サブエージェント）も、選んだモデルに向けます。1回の呼び出しを待つ時間は1時間にします。
   - 古い実行の道（legacy）で、Anthropic のモデル一覧と照らし合わせるのはやめます。モデルが選ばれているかだけを確かめます。
6. モデル名に `/` と `@` を使えるようにします。LM Studio の名前は `google/gemma-4-e4b` のような形だからです。

## Consequences

- 社員の記憶・名前・役割は、ほかの派遣元と同じです。替わるのは、考える場所だけです。
- 会話は Claude Code の長いシステムプロンプト（数万トークン）を毎回送ります。遅いモデルでは、最初の返事までに長くかかります。
  - 64GB の PC で DeepSeek-V4.1-Flash（233GB）を動かすと、重みの大半をディスクから読み直します。速さは別に測り、Mind Atlas の作業カードに残します。
- モデルの会話テンプレートによっては、Claude Code の送り方を断ります。例えば Qwen3.6 の jinja テンプレートは「System message must be at the beginning」で 500 を返しました。これはモデルの側の問題です。OpenCEO は、その文をそのまま会話の失敗として見せます。
- 通常のテストはオフラインのままです。サーバーは fake の `LocalModelsPort` と fetch で置き換えます。
- 実機で確かめたこと（2026-10-31）:
  - Mind Atlas の中継は、試験用の窓口（8797）で、作業ブランチから動かしました。
  - llama-server（gemma-4-E4B）と LM Studio（google/gemma-4-e4b）のどちらでも、雇う → 話す → 返事が記録される、まで通りました。
